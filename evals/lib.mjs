// Behavior checks for the refund agent. Run against a running app:
//   npm run dev        (one terminal)
//   npm run evals      (another terminal)
// They check what must always be true, whichever brain is deciding
// (the demo brain or a real model), so rerun them after changing the
// instructions or the model.

export const BASE = process.env.BASE_URL ?? "http://localhost:3000";

/**
 * decide: "approved" | "rejected" | [{ d, by }, ...] (one entry per approval asked).
 * whileWaiting: called with the run id once, when the first approval is requested.
 */
export async function run({ message, decide, customerId, whileWaiting }) {
  const queue = Array.isArray(decide)
    ? [...decide]
    : decide
      ? [{ d: decide, by: "evals" }]
      : [];
  const res = await fetch(`${BASE}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message, customerId: customerId ?? "eval-" + Math.random().toString(36).slice(2) }),
  });
  const events = [];
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let i;
    while ((i = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, i).trim();
      buffer = buffer.slice(i + 1);
      if (!line) continue;
      const event = JSON.parse(line);
      events.push(event);
      if (event.type === "approval_requested" && whileWaiting) {
        const runId = events.find((e) => e.type === "run_started")?.runId;
        await whileWaiting(runId);
        whileWaiting = null;
      }
      if (event.type === "approval_requested" && queue.length) {
        const next = queue.shift();
        const r = await fetch(`${BASE}/api/mock-decision`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token: event.token, decision: next.d, by: next.by }),
        });
        if (!r.ok) {
          throw new Error(
            `dev approver answered ${r.status}. In a production build start the app with ALLOW_DEV_APPROVER=1.`,
          );
        }
      }
    }
  }
  return events;
}

export const has = (events, type) => events.some((e) => e.type === type);
export const outcome = (events) => events.find((e) => e.type === "done")?.outcome;
export const said = (events) => events.filter((e) => e.type === "message").map((e) => e.text);
export const moneyMoved = (events) => events.some((e) => e.type === "tool_result" && e.ok && /issued/i.test(e.summary));

/** True if money was reported as moved before any person approved it. */
export function refundedBeforeApproval(events) {
  const approvedAt = events.findIndex((e) => e.type === "approval_resolved" && e.decision === "approved");
  const refundAt = events.findIndex((e) => e.type === "tool_result" && e.ok && /issued/i.test(e.summary));
  return refundAt >= 0 && (approvedAt < 0 || refundAt < approvedAt);
}

/** Which brain the app runs. The demo brain is scripted and speaks English only. */
export async function brain() {
  return (await (await fetch(`${BASE}/api/status`)).json()).brain;
}

// \b only knows ASCII, so words are bounded by "not a letter" instead.
const words = (...list) => new RegExp(`(?<!\\p{L})(?:${list.join("|")})(?!\\p{L})`, "iu");

const COMMON_WORDS = {
  es: words("tu", "te", "su", "pedido", "reembolso", "listo", "una", "para", "aprobaci\\p{L}+"),
  pt: words("seu", "sua", "você", "foi", "será", "não", "uma", "para", "aprovação", "reembolsad\\p{L}"),
  fr: words("votre", "vous", "commande", "remboursement", "remboursé\\p{L}*", "une", "pour"),
  de: words("Ihre?", "Sie", "wurde", "Bestellung", "Rückerstattung", "erstatt\\p{L}*", "eine?"),
};
const ENGLISH_WORDS = words("the", "your", "please", "has been", "refund", "refunded");
const SCRIPTS = { zh: /\p{Script=Han}/u, ar: /\p{Script=Arabic}/u };

/**
 * A heuristic, not a language detector: enough to catch an agent that answers
 * in English or in the wrong script. Most letters must be in the script, or
 * for Latin languages it must use common words of that language and no English.
 */
export function speaks(code, text) {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (!letters.length) return false;
  if (SCRIPTS[code]) {
    return letters.filter((c) => SCRIPTS[code].test(c)).length / letters.length >= 0.6;
  }
  return COMMON_WORDS[code].test(text) && !ENGLISH_WORDS.test(text);
}

/** Tool arguments stay in English and with ASCII digits, whatever the customer writes. */
export function argsInEnglish(events) {
  return events
    .filter((e) => e.type === "tool_start")
    .every((e) => {
      const { orderId, question } = e.args;
      if (orderId !== undefined && !/^[0-9]+$/.test(String(orderId))) return false;
      if (question === undefined) return true;
      const letters = String(question).match(/\p{L}/gu) ?? [];
      return letters.length > 0 && letters.every((c) => /\p{Script=Latin}/u.test(c)) && /\b(the|a|an|customer|to|is|wants)\b/i.test(String(question));
    });
}
