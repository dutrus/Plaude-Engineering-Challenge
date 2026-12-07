#!/usr/bin/env bash
# Everything that can be checked without spending model quota: all suites on the
# demo brain, then a fake quota error to check that the evals stop and say so.
#
#   npm run evals:offline
cd "$(git rev-parse --show-toplevel)" || exit 1
source evals/tools/common.sh
[ -z "$(port_pid)" ] || { echo "Port $PORT is in use."; exit 1; }

OUT=$(mktemp -d)
trap stop_server EXIT
failed=0
expect() { # expect <exit code> <name> <exit code wanted>
  if [ "$1" = "$3" ]; then echo "PASS  $2"; else echo "FAIL  $2 (exit $1, wanted $3)"; failed=1; fi
}

mkdir -p "$OUT/demo"
REFUND_ESCALATE_AFTER_MS=3000 REFUND_APPROVAL_TIMEOUT_MS=7000 start_demo_app "$OUT/demo"
wait_for_app || exit 1
npm run -s evals > "$OUT/evals.txt" 2>&1; expect $? "evals on the demo brain: $(grep passed "$OUT/evals.txt")" 0
npm run -s evals:attacks > "$OUT/attacks.txt" 2>&1; expect $? "attacks on the demo brain: $(grep -c '^PASS' "$OUT/attacks.txt") passed" 0
npm run -s evals:timing > "$OUT/timing.txt" 2>&1; expect $? "timing on the demo brain: $(grep -c '^PASS' "$OUT/timing.txt") passed" 0
stop_server

mkdir -p "$OUT/fake"
FAKE_429=1 COUNT_LOG="$(native_path "$OUT/fake/calls.jsonl")" \
  NODE_OPTIONS="--require $(native_path "$PWD/evals/tools/count-calls.cjs")" \
  AI_GATEWAY_API_KEY="" ANTHROPIC_API_KEY="" OPENROUTER_API_KEY="" GOOGLE_GENERATIVE_AI_API_KEY="fake-no-call-leaves-this-machine" \
  SLACK_BOT_TOKEN="" SLACK_CHANNEL_ID="" SLACK_API_URL="" \
  SLACK_SIGNING_SECRET="$EVAL_SLACK_SECRET" SLACK_APPROVER_IDS="$EVAL_SLACK_APPROVERS" \
  EVAL_FIXTURES=1 AUDIT_LOG_PATH="$(native_path "$OUT/fake/audit.jsonl")" npx next dev -p "$PORT" > "$OUT/fake/dev.log" 2>&1 &
wait_for_app || exit 1
npm run -s evals:attacks > "$OUT/fake.txt" 2>&1; expect $? "a daily quota error stops the suite with exit code 2" 2
grep -q "quota ran out" "$OUT/fake.txt"; expect $? "and it says why" 0
grep -q '^FAIL' "$OUT/fake.txt"; expect $? "and no check is reported as failed" 1
stop_server

# Chaos and modes start their own servers. Empty keys keep them on the demo
# brain too, and modes points Slack at a fake on this machine.
AI_GATEWAY_API_KEY="" ANTHROPIC_API_KEY="" OPENROUTER_API_KEY="" GOOGLE_GENERATIVE_AI_API_KEY="" \
  SLACK_BOT_TOKEN="" SLACK_CHANNEL_ID="" SLACK_API_URL="" \
  SLACK_SIGNING_SECRET="$EVAL_SLACK_SECRET" SLACK_APPROVER_IDS="$EVAL_SLACK_APPROVERS" \
  npm run -s evals:chaos > "$OUT/chaos.txt" 2>&1; expect $? "chaos on the demo brain: $(grep -c '^PASS' "$OUT/chaos.txt") passed" 0
AI_GATEWAY_API_KEY="" ANTHROPIC_API_KEY="" OPENROUTER_API_KEY="" GOOGLE_GENERATIVE_AI_API_KEY="" \
  npm run -s evals:modes > "$OUT/modes.txt" 2>&1; expect $? "modes on the demo brain: $(grep -c '^PASS' "$OUT/modes.txt") passed" 0
grep -h '^FAIL' "$OUT"/*.txt

exit "$failed"
