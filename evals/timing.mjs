// Real waiting: escalation and timeout. Start the app with short timings:
//   REFUND_ESCALATE_AFTER_MS=3000 REFUND_APPROVAL_TIMEOUT_MS=7000 npm run dev
// then, in another terminal:
//   npm run evals:timing
import { has, moneyMoved, outcome, run } from "./lib.mjs";

let failed = 0;
const report = (ok, name) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  if (!ok) failed++;
};

const silent = await run({ message: "Refund $800 for order #2210" });
report(
  silent.some((e) => e.type === "approval_note" && e.kind === "escalated") &&
    silent.find((e) => e.type === "approval_resolved")?.decision === "timeout" &&
    outcome(silent) === "escalated" &&
    !moneyMoved(silent),
  "nobody answers: it escalates, then gives up, and the refund is never sent",
);

const late = await run({ message: "Refund $800 for order #2210", decide: "approved" });
report(has(late, "approval_requested") && outcome(late) === "refunded", "a normal approval still works with short timings");

process.exit(failed ? 1 : 0);
