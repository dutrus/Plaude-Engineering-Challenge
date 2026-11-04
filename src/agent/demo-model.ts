import type { LanguageModelV3Prompt, LanguageModelV3StreamPart } from "@ai-sdk/provider";
import { MockLanguageModelV3 } from "ai/test";
import { parseAmount, parseOrderId } from "@/lib/parse";

/**
 * The demo "brain": a scripted stand-in for the model, used when no API key
 * is set. It makes the same kind of decisions the instructions describe
 * (ask for what is missing, look up, refund, escalate), so the whole machinery
 * around it (tools, policy, hook, Slack) runs for real. It only speaks English:
 * answering in the customer's language takes a real model.
 */

type Part = LanguageModelV3StreamPart;

type Move = { text?: string; call?: { name: string; input: unknown } };

function firstUserText(prompt: LanguageModelV3Prompt): string {
  for (const m of prompt) {
    if (m.role === "user") {
      return m.content.map((p) => (p.type === "text" ? p.text : "")).join(" ");
    }
  }
  return "";
}

/** Latest result of each tool, as plain objects. */
function toolResults(prompt: LanguageModelV3Prompt): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const m of prompt) {
    if (m.role !== "tool") continue;
    for (const p of m.content) {
      if (p.type !== "tool-result") continue;
      const o = p.output;
      const value = o.type === "json" ? o.value : o.type === "text" ? safeJson(o.value) : {};
      out[p.toolName] = (value ?? {}) as Record<string, unknown>;
    }
  }
  return out;
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return { status: s };
  }
}

export function decideNextMove(prompt: LanguageModelV3Prompt): Move {
  const request = firstUserText(prompt);
  const amount = parseAmount(request);
  const orderId = parseOrderId(request);
  const results = toolResults(prompt);

  // 1. After a tool came back, react to it.
  const refund = results.issueRefund;
  if (refund) {
    const money = (n: number) =>
      "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    switch (refund.status) {
      case "refunded":
        return {
          text: `Done. I refunded ${money(amount ?? 0)} to your original payment method. It should show up in 3 to 5 business days.`,
        };
      case "rejected":
        return {
          text: "A reviewer did not approve this refund, so I have not sent it. A teammate will write to you with the details.",
        };
      case "timeout":
        return {
          text: "I could not get an answer in time, so I have not sent the refund. A teammate will follow up.",
        };
      case "already_refunded":
        return { text: "That order was already refunded, so I cannot refund it again." };
      case "exceeds_paid":
        return { text: "I can only refund up to what was paid for that order." };
      default:
        return { text: "I could not send that refund. A teammate will check it and follow up." };
    }
  }

  const human = results.requestHumanInput;
  if (human) {
    return human.status === "approved"
      ? { text: "A teammate will contact you shortly to sort this out." }
      : { text: "Could you tell me your order number and the amount you would like refunded?" };
  }

  const order = results.lookupOrder;
  if (order) {
    if (order.found === false) {
      return { text: "I could not find that order. Could you check the number?" };
    }
    const paid = Number(order.paid);
    if (amount !== null && amount > paid) {
      return { text: `That order was paid ${paid}. I can refund up to that amount.` };
    }
    return { call: { name: "issueRefund", input: { orderId: String(order.id), amount } } };
  }

  // 2. First move: decide from the request.
  if (amount === null) {
    return {
      text: "I can help with that. I need a teammate to look at this request first.",
      call: {
        name: "requestHumanInput",
        input: { question: "The customer did not give an order or an amount." },
      },
    };
  }
  if (!orderId) {
    return { text: "Sure. What is your order number?" };
  }
  return {
    text: `Sure, let me check order #${orderId}.`,
    call: { name: "lookupOrder", input: { orderId } },
  };
}

function toStream(move: Move): Part[] {
  const parts: Part[] = [
    { type: "stream-start", warnings: [] },
    { type: "response-metadata", id: "demo", modelId: "demo-brain", timestamp: new Date() },
  ];
  if (move.text) {
    parts.push(
      { type: "text-start", id: "1" },
      { type: "text-delta", id: "1", delta: move.text },
      { type: "text-end", id: "1" },
    );
  }
  if (move.call) {
    parts.push({
      type: "tool-call",
      toolCallId: "call-" + crypto.randomUUID().slice(0, 8),
      toolName: move.call.name,
      input: JSON.stringify(move.call.input),
    });
  }
  parts.push({
    type: "finish",
    finishReason: { unified: move.call ? "tool-calls" : "stop", raw: undefined },
    usage: {
      inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 0, text: 0, reasoning: 0 },
    },
  });
  return parts;
}

export function createDemoModel() {
  return new MockLanguageModelV3({
    doStream: async (options) => ({
      stream: new ReadableStream<Part>({
        start(controller) {
          for (const p of toStream(decideNextMove(options.prompt))) controller.enqueue(p);
          controller.close();
        },
      }),
    }),
  });
}
