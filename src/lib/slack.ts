import { createHmac, timingSafeEqual } from "node:crypto";
import { testSwitch } from "./test-switch.ts";

/**
 * Everything Slack. Optional: if the env vars are missing the agent still
 * works and the approval card shows up in the app only.
 */

export function slackConfigured(): boolean {
  return Boolean(process.env.SLACK_BOT_TOKEN && process.env.SLACK_CHANNEL_ID);
}

/**
 * Slack signs every request: HMAC-SHA256 of "v0:<timestamp>:<raw body>".
 * Reject anything older than 5 minutes so a captured request cannot be replayed.
 */
export function verifySlackSignature(
  rawBody: string,
  timestamp: string | null,
  signature: string | null,
  secret: string | undefined,
  nowMs = Date.now(),
): boolean {
  if (!secret || !timestamp || !signature) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(nowMs / 1000 - ts) > 60 * 5) return false;
  const expected =
    "v0=" +
    createHmac("sha256", secret).update(`v0:${timestamp}:${rawBody}`).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Only these Slack user ids can approve. Comma separated, empty = nobody. */
export function isAuthorizedApprover(userId: string): boolean {
  const allowed = (process.env.SLACK_APPROVER_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return allowed.includes(userId);
}

type Block = Record<string, unknown>;

/**
 * Text that a customer or a model can influence goes through this before it
 * reaches Slack: no mentions (<!channel>), no links dressed as buttons, no
 * fake formatting, and a length cap. These are the three characters Slack
 * asks to escape in mrkdwn.
 */
export function slackText(text: string, max = 500): string {
  const clipped = text.length > max ? text.slice(0, max) + "…" : text;
  return clipped.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const RISK_LABEL: Record<string, (n?: number) => string> = {
  velocity: (n) => `${n} requests from this customer in 24h`,
  bypass: () => "asked to skip the approval",
  delivered: () => "order shows as delivered",
  high_amount: () => "very high amount",
};

/**
 * Links in text nobody verified are defused before an approver sees them:
 * "https://evil.example/pay" becomes "hxxps[://]evil[.]example/pay", and a
 * bare "www.evil.example" or "evil.example" loses its dots the same way.
 */
export function defuseLinks(text: string): string {
  return text
    .replace(/\b(?:https?|ftp):\/\/[^\s<>]+/gi, (url) =>
      url.replace(/^http/i, "hxxp").replace(/^ftp/i, "fxp").replace("://", "[://]").replace(/\./g, "[.]"),
    )
    .replace(/\b(?:[a-z0-9-]+\.)+[a-z]{2,}\b/gi, (host) => host.replace(/\./g, "[.]"));
}

export function approvalBlocks(input: {
  token: string;
  amount: number | null;
  /** What the order will have been refunded in total, this refund included. */
  total?: number | null;
  orderId: string | null;
  reason: "over_limit" | "ambiguous" | "previously_rejected";
  question?: string;
  /** The question was written by the model from the customer's words. */
  questionFromAgent?: boolean;
  step?: number;
  of?: number;
  escalated?: boolean;
  risk?: { score: number; level: string; factors: { code: string; n?: number }[] };
}): Block[] {
  const title = input.escalated
    ? ":rotating_light: *ESCALATED: nobody has answered yet*"
    : input.reason === "over_limit"
      ? ":warning: *Refund needs approval*"
      : input.reason === "previously_rejected"
        ? ":warning: *Refund needs approval: a refund for this order was rejected before*"
      : ":question: *A customer request needs a person*";
  const fields = [
    `*Amount*\n${input.amount === null ? "not stated" : "$" + input.amount.toFixed(2)}`,
    `*Order*\n${input.orderId ? "#" + slackText(input.orderId, 20) : "not stated"}`,
  ];
  if (typeof input.total === "number" && input.amount !== null) {
    fields.push(`*Order total after this*\n$${input.total.toFixed(2)}`);
  }
  if (input.of && input.of > 1) {
    fields.push(`*Approval*\n${input.step} of ${input.of} (two different people)`);
  }
  const blocks: Block[] = [
    { type: "section", text: { type: "mrkdwn", text: title } },
    { type: "section", fields: fields.map((text) => ({ type: "mrkdwn", text })) },
  ];
  if (input.risk) {
    const why = input.risk.factors.length
      ? input.risk.factors.map((f) => RISK_LABEL[f.code]?.(f.n) ?? f.code).join(", ")
      : "no flags";
    blocks.push({
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*Risk signals* ${input.risk.level.toUpperCase()} (${input.risk.score}/100)\n${why}. Rules, not a verdict: you decide.`,
      },
    });
  }
  if (input.question && input.questionFromAgent) {
    // Plain text: Slack formats nothing in it, no mentions, no links, no bold.
    blocks.push(
      {
        type: "section",
        text: { type: "mrkdwn", text: "*Why* _(written by the agent from the customer's message, unverified)_" },
      },
      {
        type: "section",
        text: { type: "plain_text", text: defuseLinks(input.question).slice(0, 500), emoji: false },
      },
    );
  } else if (input.question) {
    blocks.push({
      type: "section",
      text: { type: "mrkdwn", text: `*Why*\n${slackText(input.question)}` },
    });
  }
  blocks.push({
    type: "actions",
    block_id: "approval",
    elements: [
      {
        type: "button",
        action_id: "approve",
        text: { type: "plain_text", text: "Approve" },
        style: "primary",
        value: input.token,
      },
      {
        type: "button",
        action_id: "reject",
        text: { type: "plain_text", text: "Reject" },
        style: "danger",
        value: input.token,
      },
    ],
  });
  return blocks;
}

/** SLACK_API_URL is for tests only (a fake Slack), and ignored in production. */
async function slackApi(method: string, body: Record<string, unknown>) {
  const base = testSwitch("SLACK_API_URL") ?? "https://slack.com/api";
  const res = await fetch(`${base}/${method}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      Authorization: `Bearer ${process.env.SLACK_BOT_TOKEN}`,
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as { ok: boolean; error?: string; ts?: string; channel?: string };
  if (!data.ok) throw new Error(`slack_${method}_${data.error ?? "failed"}`);
  return data;
}

export async function postApproval(input: Parameters<typeof approvalBlocks>[0]) {
  const data = await slackApi("chat.postMessage", {
    channel: process.env.SLACK_CHANNEL_ID,
    text: "Refund Desk: a person needs to decide",
    blocks: approvalBlocks(input),
  });
  return { channel: data.channel as string, ts: data.ts as string };
}

export async function closeApprovalMessage(
  ref: { channel: string; ts: string },
  text: string,
) {
  // The closing names the approver, a name anyone can set: escape it too.
  const safe = slackText(text, 300);
  await slackApi("chat.update", {
    channel: ref.channel,
    ts: ref.ts,
    text: safe,
    blocks: [{ type: "section", text: { type: "mrkdwn", text: safe } }],
  });
}
