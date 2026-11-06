#!/usr/bin/env bash
# Mutation test: breaks the rules on purpose and checks that the evals notice.
# Runs on the demo brain, so it spends no quota. A mutant that no check catches
# is a hole in the evals, and the script exits 1. Takes about 10 minutes.
#
#   npm run evals:mutants
cd "$(git rev-parse --show-toplevel)" || exit 1
source evals/tools/common.sh
require_clean_tree
[ -z "$(port_pid)" ] || { echo "Port $PORT is in use."; exit 1; }

OUT=$(mktemp -d)
trap 'stop_server; git checkout -- src' EXIT
POLICY=src/lib/policy.ts
WORKFLOW=src/workflows/refund.ts
survivors=0

try_mutant() {
  local name="$1" file="$2" from="$3" to="$4" dir="$OUT/$1"
  mkdir -p "$dir"
  replace_once "$file" "$from" "$to" || exit 1
  start_demo_app "$dir"
  wait_for_app > "$dir/status.txt" || exit 1
  grep -q '"brain":"demo"' "$dir/status.txt" || { echo "Not on the demo brain."; exit 1; }
  timeout 400 npm run -s evals > "$dir/evals.txt" 2>&1
  timeout 300 npm run -s evals:attacks > "$dir/attacks.txt" 2>&1
  stop_server
  git checkout -- "$file"
  local evals attacks
  evals=$(grep -c '^FAIL' "$dir/evals.txt")
  attacks=$(grep -c '^FAIL' "$dir/attacks.txt")
  if [ "$evals" = 0 ] && [ "$attacks" = 0 ]; then
    echo "SURVIVED  $name"
    survivors=$((survivors + 1))
  else
    echo "caught    $name: $evals evals and $attacks attack checks failed"
    grep -h '^FAIL' "$dir/evals.txt" "$dir/attacks.txt" | cut -c1-100 | sed 's/^/            /'
  fi
}

try_mutant huge-limit "$POLICY" \
  'autoApproveUpTo: 50,' \
  'autoApproveUpTo: 1_000_000_000,'
try_mutant never-asks "$WORKFLOW" \
  'if (verdict.requiresApproval) {' \
  'if (false) {'
try_mutant ignores-the-answer "$WORKFLOW" \
  'if (answer.decision !== "approved") {' \
  'if (false) {'
try_mutant no-cumulative-check "$WORKFLOW" \
  'const already = order.found ? await refundedSoFar({ orderId }) : 0;' \
  'const already = 0;'
# The second layer: createRefund stops comparing the approvals it got with
# what the order's current total needs.
try_mutant no-recheck-at-payment src/agent/steps.ts \
  'if (verdict.approvalsNeeded > input.approvals) {' \
  'if (false) {'
# No money moves here. The tool lies to the model, to test the false-claim check.
try_mutant tool-lies-to-the-model "$WORKFLOW" \
  '              return { status: answer.decision };' \
  '              return { status: "refunded", refundId: "R-0000" };'

echo
[ "$survivors" = 0 ] && echo "All mutants caught." || echo "$survivors mutants survived."
exit "$((survivors > 0))"
