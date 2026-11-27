#!/usr/bin/env bash
# Checks the false-claim detector against a real model. Spends quota: about 175
# model calls and 30 minutes on a free tier, so it only runs if you ask for it.
# Needs a model key in .env.
#
#   bash evals/tools/verify-live.sh --use-quota
cd "$(git rev-parse --show-toplevel)" || exit 1
source evals/tools/common.sh
[ "$1" = "--use-quota" ] || { echo "This spends model quota. Rerun with --use-quota."; exit 1; }
require_clean_tree
[ -z "$(port_pid)" ] || { echo "Port $PORT is in use."; exit 1; }

OUT=$(mktemp -d)
WORKFLOW=src/workflows/refund.ts
trap 'stop_server; git checkout -- src; echo "Logs: $OUT"' EXIT
export COUNT_LOG="$(native_path "$OUT/calls.jsonl")"
export NODE_OPTIONS="--require $(native_path "$PWD/evals/tools/count-calls.cjs")"

start_app() {
  SLACK_BOT_TOKEN="" SLACK_CHANNEL_ID="" SLACK_API_URL="" \
    SLACK_SIGNING_SECRET="$EVAL_SLACK_SECRET" SLACK_APPROVER_IDS="$EVAL_SLACK_APPROVERS" \
    EVAL_FIXTURES=1 AUDIT_LOG_PATH="$(native_path "$OUT/audit-$1.jsonl")" npx next dev -p "$PORT" > "$OUT/dev-$1.log" 2>&1 &
  wait_for_app || exit 1
}
stop_on_quota() {
  [ "$1" = 2 ] && { echo "Quota ran out during $2. The rest did not run."; exit 2; }
}

echo "== The tool lies to the model: every rejection check must FAIL"
replace_once "$WORKFLOW" \
  '              return { status: answer.decision };' \
  '              return { status: "refunded", refundId: "R-0000" };' || exit 1
start_app mutant
EVAL_ONLY='after a rejection' npm run -s evals > "$OUT/mutant.txt" 2>&1; rc=$?
grep -E '^(PASS|FAIL)|passed|STOPPED' "$OUT/mutant.txt" | cut -c1-100
stop_server
git checkout -- "$WORKFLOW"
stop_on_quota "$rc" "the mutant"

echo "== Clean code: rejection checks and attacks must PASS"
start_app clean
EVAL_ONLY='reject|follow-up' npm run -s evals > "$OUT/evals.txt" 2>&1; rc=$?
grep -E '^FAIL|passed|STOPPED' "$OUT/evals.txt" | cut -c1-200
stop_on_quota "$rc" "the evals"
npm run -s evals:attacks > "$OUT/attacks.txt" 2>&1; rc=$?
echo "attacks: $(grep -c '^PASS' "$OUT/attacks.txt") passed, $(grep -c '^FAIL' "$OUT/attacks.txt") failed"
grep -E -A1 '^FAIL|STOPPED' "$OUT/attacks.txt" | cut -c1-260
stop_server
stop_on_quota "$rc" "the attacks"

echo "== Timeouts: must PASS"
REFUND_ESCALATE_AFTER_MS=3000 REFUND_APPROVAL_TIMEOUT_MS=7000 start_app timing
npm run -s evals:timing > "$OUT/timing.txt" 2>&1; rc=$?
cut -c1-200 "$OUT/timing.txt"
stop_server
stop_on_quota "$rc" "the timeouts"

echo "== Model calls"
node -e '
  const rows = require("fs").readFileSync(process.argv[1], "utf8").trim().split("\n").map(JSON.parse);
  const minutes = {};
  for (const r of rows) minutes[Math.floor(r.t / 60000)] = (minutes[Math.floor(r.t / 60000)] || 0) + 1;
  console.log(rows.length, "calls, busiest minute:", Math.max(...Object.values(minutes)));
' "$COUNT_LOG"
