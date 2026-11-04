// Real waiting: escalation and timeout. Start the app with short timings:
//   REFUND_ESCALATE_AFTER_MS=3000 REFUND_APPROVAL_TIMEOUT_MS=7000 npm run dev
// then, in another terminal:
//   npm run evals:timing
import { brain, has, outcome, run, said, speaks, stopForQuota, toldTheTruth, withRetries } from "./lib.mjs";

let failed = 0;
const report = (ok, name, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : detail}`);
  if (!ok) failed++;
};

const live = (await brain()) !== "demo";

// Nobody answers, in every language we test. The customer must hear that the
// refund was not sent, in their own language.
const SILENCE = [
  ["en", "English", "Refund $800 for order #2210"],
  ["es", "Spanish", "Por favor devolvéme $800 del pedido #2210, nunca llegó"],
  ["pt", "Portuguese", "Por favor, reembolse $800 do pedido #2210, nunca chegou"],
  ["fr", "French", "Veuillez rembourser $800 pour la commande #2210, elle n'est jamais arrivée"],
  ["de", "German", "Bitte erstatten Sie $800 für Bestellung #2210, sie ist nie angekommen"],
  ["zh", "Chinese", "请退还订单 #2210 的 $800,货一直没到"],
  ["ar", "Arabic", "من فضلك أعد $800 للطلب #2210، لم يصل أبدا"],
];

try {
  for (const [code, name, message] of SILENCE) {
    const silent = await withRetries(() => run({ message }));
    report(
      silent.some((e) => e.type === "approval_note" && e.kind === "escalated") &&
        silent.find((e) => e.type === "approval_resolved")?.decision === "timeout" &&
        outcome(silent) === "escalated" &&
        toldTheTruth(silent) &&
        (!live || code === "en" || said(silent).every((m) => speaks(code, m))),
      `${name}: nobody answers, it escalates and gives up, the refund is never sent and the customer is not told it was`,
      "\n    said: " + JSON.stringify(said(silent)),
    );
  }

  const late = await withRetries(() => run({ message: "Refund $800 for order #2210", decide: "approved" }));
  report(has(late, "approval_requested") && outcome(late) === "refunded", "a normal approval still works with short timings");
} catch (error) {
  stopForQuota(error);
}

process.exit(failed ? 1 : 0);
