# Shared by the scripts in this folder. Source it from the repo root.

PORT=3000

port_pid() {
  if command -v netstat >/dev/null && [ "$OS" = "Windows_NT" ]; then
    netstat -ano | grep -E ":$PORT .*LISTENING" | awk '{print $NF}' | head -1
  else
    lsof -ti "tcp:$PORT" -sTCP:LISTEN 2>/dev/null | head -1
  fi
}

# Kill by PID, never by name: other Next apps may be running.
stop_server() {
  local pid
  pid=$(port_pid)
  if [ -n "$pid" ]; then
    if [ "$OS" = "Windows_NT" ]; then taskkill //PID "$pid" //T //F >/dev/null 2>&1; else kill -9 "$pid"; fi
  fi
  sleep 2
}

# Waits for the app and prints which brain it runs.
wait_for_app() {
  for _ in $(seq 1 60); do
    curl -sf "localhost:$PORT/api/status" && { echo; return 0; }
    sleep 2
  done
  echo "the app did not start"
  return 1
}

native_path() {
  if command -v cygpath >/dev/null; then cygpath -m "$1"; else echo "$1"; fi
}

# Test-only secrets, new on every run. The evals read them to sign Slack clicks
# and to read the audit log; chaos and modes pass them to their own servers.
export EVAL_SLACK_SECRET="eval-slack-$RANDOM$RANDOM"
export AUDIT_ADMIN_TOKEN="eval-admin-$RANDOM$RANDOM$RANDOM"
export EVAL_SLACK_APPROVERS="UEVALANA,UEVALBETO"
# The suites send hundreds of requests a minute from one IP. evals:modes sets
# its own low limit to test the limiter itself.
export RATE_LIMIT_PER_MINUTE=100000

# Empty values win over .env, which keeps a run on the demo brain and off any
# quota, and off any real Slack workspace (no bot token: approvals stay in the app).
start_demo_app() {
  AI_GATEWAY_API_KEY="" ANTHROPIC_API_KEY="" OPENROUTER_API_KEY="" GOOGLE_GENERATIVE_AI_API_KEY="" \
    SLACK_BOT_TOKEN="" SLACK_CHANNEL_ID="" SLACK_API_URL="" MODEL_CALLS_PER_HOUR=1000000 EVAL_FIXTURES=1 \
    SLACK_SIGNING_SECRET="$EVAL_SLACK_SECRET" SLACK_APPROVER_IDS="$EVAL_SLACK_APPROVERS" \
    AUDIT_LOG_PATH="$(native_path "$1/audit.jsonl")" npx next dev -p "$PORT" > "$1/dev.log" 2>&1 &
}

# Replaces text that must appear exactly once. Fails loudly if the code moved.
replace_once() {
  FROM="$2" TO="$3" node -e '
    const fs = require("fs");
    const file = process.argv[1];
    const source = fs.readFileSync(file, "utf8");
    const count = source.split(process.env.FROM).length - 1;
    if (count !== 1) { console.error(`${file}: expected 1 match, got ${count}`); process.exit(1); }
    fs.writeFileSync(file, source.replace(process.env.FROM, () => process.env.TO));
  ' "$1"
}

require_clean_tree() {
  git diff --quiet HEAD || { echo "Commit or stash your changes first: this script restores files with git."; exit 1; }
}
