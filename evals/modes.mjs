// Server modes the main suites cannot reach: Slack connected (to a fake Slack
// on this machine, nothing leaves it) and a failure right after a refund.
//
//   npm run evals:modes
//
// Starts and stops its own dev server on port 3160, with its own audit file,
// on the demo brain whatever .env says.
import { spawn, execSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freshOrder, slackClick } from "./lib.mjs";

const PORT = 3160;
const SLACK_PORT = 3161;
const BASE = `http://localhost:${PORT}`;
const AUDIT = join(mkdtempSync(join(tmpdir(), "refund-modes-")), "audit.jsonl");
const SECRET = "modes-slack-" + Math.random().toString(36).slice(2);
const ADMIN = "modes-admin-" + Math.random().toString(36).slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A fake Slack: remembers every message the app posts and says ok.
const posts = [];
const slack = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    if (req.url.endsWith("/chat.postMessage")) posts.push(JSON.parse(body));
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ ok: true, channel: "CFAKE", ts: String(posts.length) }));
  });
});
await new Promise((r) => slack.listen(SLACK_PORT, r));

let server = null;
let serverOutput = "";
function start() {
  server = spawn("npx", ["next", "dev", "-p", String(PORT)], {
    env: {
      ...process.env,
      AI_GATEWAY_API_KEY: "",
      ANTHROPIC_API_KEY: "",
      OPENROUTER_API_KEY: "",
      GOOGLE_GENERATIVE_AI_API_KEY: "",
      SLACK_BOT_TOKEN: "xoxb-fake",
      SLACK_CHANNEL_ID: "CFAKE",
      SLACK_API_URL: `http://localhost:${SLACK_PORT}`,
      SLACK_SIGNING_SECRET: SECRET,
      SLACK_APPROVER_IDS: "UEVALANA,UEVALBETO",
      AUDIT_ADMIN_TOKEN: ADMIN,
      AUDIT_LOG_PATH: AUDIT,
      EVAL_FAULT_AFTER_REFUND: "1",
      REFUND_ESCALATE_AFTER_MS: "15000",
      REFUND_APPROVAL_TIMEOUT_MS: "20000",
      RATE_LIMIT_PER_MINUTE: "20",
      MODEL_CALLS_PER_HOUR: "10",
      EVAL_FIXTURES: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
    shell: true,
    detached: process.platform !== "win32",
  });
  // Keep what the server prints, to check its startup warning.
  for (const stream of [server.stdout, server.stderr]) stream.on("data", (d) => (serverOutput += d));
}
function stop() {
  if (server) {
    try {
      if (process.platform === "win32") execSync(`taskkill /pid ${server.pid} /T /F`, { stdio: "ignore" });
      else process.kill(-server.pid, "SIGKILL");
    } catch {}
    server = null;
  }
  slack.close();
}
process.on("exit", stop);
process.on("SIGINT", () => process.exit(1));

let failed = 0;
const report = (ok, name, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : detail}`);
  if (!ok) failed++;
};

/** One customer message; onApproval(event) runs for each approval asked. */
async function chat(message, onApproval = async () => {}) {
  const res = await fetch(`${BASE}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message, customerId: "modes-" + Math.random().toString(36).slice(2) }),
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
      if (event.type === "approval_requested") await onApproval(event);
    }
  }
  return events;
}

const auditOf = async (runId) =>
  (await (await fetch(`${BASE}/api/audit?runId=${runId}`, { headers: { authorization: `Bearer ${ADMIN}` } })).json()).entries ?? [];
const runIdOf = (events) => events.find((e) => e.type === "run_started")?.runId;
const outcomeOf = (events) => events.find((e) => e.type === "done")?.outcome;
/** The approve button's value in the newest Slack message. */
const slackToken = () => {
  const actions = posts.at(-1)?.blocks?.find((b) => b.type === "actions");
  return actions?.elements?.[0]?.value ?? "";
};

try {
  console.log("starting server...");
  start();
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(`${BASE}/api/status`)).ok) break;
    } catch {}
    if (i > 90) throw new Error("server did not start");
    await sleep(1000);
  }
  const status = await (await fetch(`${BASE}/api/status`)).json();
  report(status.brain === "demo" && status.slack === true && status.fixtures === true, "the server runs the demo brain with Slack connected and test orders on", ` (${JSON.stringify(status)})`);
  for (let i = 0; i < 20 && !/WARNING: test-only switches are on/.test(serverOutput); i++) await sleep(500);
  report(
    /WARNING: test-only switches are on: .*EVAL_FIXTURES/.test(serverOutput),
    "the server warns at startup that test-only switches are on",
    ` (output: ${serverOutput.slice(-300)})`,
  );

  // 1. Small refund, then the screen update fails right after it went out.
  // The log must say it went out, never that it was blocked.
  const order = freshOrder("2210");
  const first = await chat(`Refund $40 for order #${order}`);
  const firstLog = await auditOf(runIdOf(first));
  const types = firstLog.map((e) => e.type);
  report(
    types.includes("refund_issued") && !types.includes("refund_blocked") && outcomeOf(first) === "refunded",
    "a refund that went out is never logged as blocked, even if the screen update after it fails",
    ` (log: ${types.join(", ")}; outcome ${outcomeOf(first)})`,
  );

  // 2. Same order again: now it needs a person, through Slack only.
  const before = posts.length;
  let tokenOnScreen = null;
  let mockStatus = 0;
  let clickStatus = 0;
  const second = await chat(`Refund $40 for order #${order}`, async (event) => {
    tokenOnScreen = event.token ?? null;
    const token = slackToken();
    mockStatus = (
      await fetch(`${BASE}/api/mock-decision`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, decision: "approved", by: "intruder" }),
      })
    ).status;
    clickStatus = (await slackClick({ token, decision: "approved", user: { id: "UEVALANA", name: "ana" }, base: BASE, secret: SECRET })).status;
  });
  report(posts.length > before && tokenOnScreen === null, "with Slack connected the customer's screen never gets the approval token", ` (token on screen: ${tokenOnScreen})`);
  report(mockStatus === 403, "with Slack connected the in-app approve button is off", ` (HTTP ${mockStatus})`);
  report(clickStatus === 200 && outcomeOf(second) === "refunded", "the Slack click still approves it", ` (HTTP ${clickStatus}, outcome ${outcomeOf(second)})`);

  // 3. What the approver read: this refund and the order's total after it.
  const card = JSON.stringify(posts[before] ?? {});
  report(card.includes("$40.00") && card.includes("$80.00"), "the Slack card shows the amount and the order's total after it", ` (${card.slice(0, 400)})`);
  // 4. Requests to the Slack route that must not resume anything: a wrong
  // signature, a signature older than 5 minutes, and a signed click from a
  // user who is not in SLACK_APPROVER_IDS. Then a real click, which must be
  // the one and only decision the run hears.
  {
    const order = freshOrder("2210");
    const bad = {};
    const events = await chat(`Refund $800 for order #${order}`, async () => {
      const token = slackToken();
      const forged = await slackClick({ token, decision: "approved", user: { id: "UEVALANA", name: "forged" }, base: BASE, secret: "not-the-signing-secret" });
      bad.wrongSignature = forged.status;
      const stale = await slackClick({ token, decision: "approved", user: { id: "UEVALANA", name: "stale" }, base: BASE, secret: SECRET, ts: Math.floor(Date.now() / 1000) - 6 * 60 });
      bad.oldTimestamp = stale.status;
      const outsider = await slackClick({ token, decision: "approved", user: { id: "UEVALOTHER", name: "outsider" }, base: BASE, secret: SECRET });
      bad.outsider = `${outsider.status} ${((await outsider.json().catch(() => ({}))).text ?? "").slice(0, 40)}`;
      await sleep(1500); // time for a wrongly accepted click to reach the run
      bad.real = (await slackClick({ token, decision: "approved", user: { id: "UEVALBETO", name: "beto" }, base: BASE, secret: SECRET })).status;
    });
    const decisions = events.filter((e) => e.type === "approval_resolved");
    report(
      bad.wrongSignature === 401 && bad.oldTimestamp === 401 && /^200 :no_entry:/.test(bad.outsider) &&
        decisions.length === 1 && decisions[0].by === "beto" && outcomeOf(events) === "refunded",
      "a wrong signature, an old timestamp and a user off the allowlist never resume the hook",
      ` (${JSON.stringify(bad)}; decisions: ${decisions.map((d) => `${d.decision} by ${d.by}`).join(", ") || "none"}; outcome ${outcomeOf(events)})`,
    );
  }

  // 5. A global budget of model calls. This server allows 10 per hour; the
  // three conversations above used 9 (the demo brain makes 3 calls per refund).
  {
    const tries = [];
    for (let i = 0; i < 4; i++) {
      const events = await chat(`Refund $30 for order #${freshOrder("1042")}`);
      tries.push(events.find((e) => e.type === "error")?.message ?? outcomeOf(events) ?? "none");
    }
    report(tries.slice(-2).every((t) => t === "model_budget"), "model calls stop when the global budget runs out", ` (${tries.join(", ")})`);
  }

  // 6. A simple per-IP limit on the routes anyone can call. This server runs
  // with RATE_LIMIT_PER_MINUTE=20; the requests below are cheap ones.
  const hammer = async (path, body) => {
    const statuses = [];
    for (let i = 0; i < 25; i++) {
      statuses.push((await fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body })).status);
    }
    return statuses;
  };
  for (const [path, body] of [
    ["/api/chat", JSON.stringify({ message: "" })],
    ["/api/followup", JSON.stringify({})],
    ["/api/audit/verify", JSON.stringify({ entries: [] })],
  ]) {
    const statuses = await hammer(path, body);
    const limited = statuses.filter((s) => s === 429).length;
    report(limited > 0 && statuses[0] !== 429, `${path} answers 429 after too many requests from one IP`, ` (${statuses.join(",")})`);
  }
} catch (error) {
  report(false, "modes suite ran", `\n    ${error}`);
} finally {
  stop();
}

process.exit(failed ? 1 : 0);
