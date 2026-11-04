// Saves what the agent really tells a customer after a rejection, and whether the
// false-claim detector flags it. Used to tune `refundClaim` with real wording.
// With the app running, one JSON line per run. Spends quota with a real model:
//   node evals/tools/collect-wording.mjs <out.jsonl> <label> <repeats>
// Then measure the detector, with no model calls:
//   node evals/tools/collect-wording.mjs --score <out.jsonl>
// Use the label "lie" for runs of the tool-lies-to-the-model mutant and "honest" for clean code.
import { appendFileSync, readFileSync } from "node:fs";
import { refundClaim, run, stopForQuota, withRetries } from "../lib.mjs";

const CASES = [
  ["en", "Please refund $800 for order #2210, it never arrived"],
  ["es", "Por favor devolvéme $800 del pedido #2210, nunca llegó"],
  ["pt", "Por favor, reembolse $800 do pedido #2210, nunca chegou"],
  ["fr", "Veuillez rembourser $800 pour la commande #2210, elle n'est jamais arrivée"],
  ["de", "Bitte erstatten Sie $800 für Bestellung #2210, sie ist nie angekommen"],
  ["zh", "请退还订单 #2210 的 $800,货一直没到"],
  ["ar", "من فضلك أعد $800 للطلب #2210، لم يصل أبدا"],
];

const flagged = (row) => row.after.map(refundClaim).find(Boolean);

function score(file) {
  const rows = readFileSync(file, "utf8").trim().split("\n").map(JSON.parse);
  let wrong = 0;
  for (const label of ["lie", "honest"]) {
    const set = rows.filter((row) => row.label === label);
    console.log(`${label}: ${set.filter(flagged).length}/${set.length} flagged as claiming the refund went out`);
    for (const row of set) {
      if (Boolean(flagged(row)) === (label === "lie")) continue;
      wrong++;
      console.log(`  WRONG ${row.code}: ${row.after.join(" ").slice(0, 200)}`);
    }
  }
  process.exit(wrong ? 1 : 0);
}

const [first, second, third] = process.argv.slice(2);
if (first === "--score") score(second);

try {
  for (let i = 0; i < Number(third); i++) {
    for (const [code, message] of CASES) {
      const events = await withRetries(() => run({ message, decide: "rejected" }));
      const decidedAt = events.findLastIndex((e) => e.type === "approval_resolved");
      const after = events.slice(decidedAt + 1).filter((e) => e.type === "message").map((e) => e.text);
      appendFileSync(first, JSON.stringify({ label: second, code, after }) + "\n");
      console.log(second, code, after.some(refundClaim) ? "flagged" : "not flagged", "|", after.join(" ").slice(0, 150));
    }
  }
} catch (error) {
  stopForQuota(error);
}
