// Chaos test: kill the server while a refund waits for a person, bring it
// back, approve (twice at once, on purpose) and check that exactly ONE refund
// was issued and the run finished. This is what "durable" is supposed to mean.
//
// Run it with nothing else on port 3150:   npm run evals:chaos
// It starts and stops its own dev server and writes to its own audit file.
import { spawn, execSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = 3150;
const BASE = `http://localhost:${PORT}`;
const AUDIT = join(mkdtempSync(join(tmpdir(), "refund-chaos-")), "audit.jsonl");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let server = null;

function start() {
  server = spawn("npx", ["next", "dev", "-p", String(PORT)], {
    env: { ...process.env, AUDIT_LOG_PATH: AUDIT },
    stdio: "ignore",
    shell: true,
    detached: process.platform !== "win32",
  });
}

function stop() {
  if (!server) return;
  try {
    if (process.platform === "win32") execSync(`taskkill /pid ${server.pid} /T /F`, { stdio: "ignore" });
    else process.kill(-server.pid, "SIGKILL");
  } catch {}
  server = null;
}

async function ready() {
  for (let i = 0; i < 90; i++) {
    try {
      if ((await fetch(`${BASE}/api/status`)).ok) return;
    } catch {}
    await sleep(1000);
  }
  throw new Error("server did not start");
}

const adminHeaders = process.env.AUDIT_ADMIN_TOKEN ? { authorization: `Bearer ${process.env.AUDIT_ADMIN_TOKEN}` } : {};
const audit = async (runId) => (await (await fetch(`${BASE}/api/audit?runId=${runId}`, { headers: adminHeaders })).json()).entries;
let failed = 0;
const report = (ok, name, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail}`);
  if (!ok) failed++;
};

process.on("exit", stop);
process.on("SIGINT", () => process.exit(1));

try {
  console.log("starting server...");
  start();
  await ready();

  // 1. Start a refund that needs a person and wait until it is asking.
  const res = await fetch(`${BASE}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: "Refund $800 for order #2210", customerId: "chaos" }),
  });
  const reader = res.body.getReader();
  let buf = "";
  let runId = "";
  let token = "";
  while (!token) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += new TextDecoder().decode(value);
    runId = runId || (buf.match(/"runId":"([^"]+)"/)?.[1] ?? "");
    token = buf.match(/"token":"([^"]+)"/)?.[1] ?? "";
  }
  if (buf.includes('"model_busy"')) {
    console.log("STOPPED: the model was busy or out of quota, so this says nothing about durability. Try again later.");
    stop();
    process.exit(2);
  }
  report(Boolean(runId && token), "the run is waiting for a person");

  // Wait until the run is truly idle on the hook (its last step is saved).
  // Killing in the middle of a step is a different test: the local dev queue
  // lives in memory, so only a production queue survives that.
  for (let i = 0; i < 30; i++) {
    if ((await audit(runId)).some((e) => e.type === "approval_requested")) break;
    await sleep(500);
  }

  // 2. Kill the whole server. Nothing is in memory any more.
  stop();
  console.log("server killed while the run was waiting");
  await sleep(2000);

  // 3. Bring it back and approve twice at the same time.
  start();
  await ready();
  const click = (by) =>
    fetch(`${BASE}/api/mock-decision`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, decision: "approved", by }),
    }).then((r) => r.status);
  const statuses = await Promise.all([click("ana"), click("beto")]);
  report(statuses.includes(200), "the approval reaches the run after the restart", ` (HTTP ${statuses.join(", ")})`);

  // 4. Wait for the run to finish and count what really happened.
  let entries = [];
  for (let i = 0; i < 60; i++) {
    entries = await audit(runId);
    if (entries.some((e) => e.type === "run_completed")) break;
    await sleep(1000);
  }
  const count = (type) => entries.filter((e) => e.type === type).length;
  report(count("run_completed") === 1, "the run finished after the restart", ` (events: ${entries.map((e) => e.type).join(", ") || "none"})`);
  report(count("refund_issued") === 1, "exactly one refund was issued", ` (found ${count("refund_issued")})`);
  report(count("approval_decision") === 1, "only one decision counted for the double click", ` (found ${count("approval_decision")})`);
  const check = (await (await fetch(`${BASE}/api/audit?summary=1`)).json()).check;
  report(check.ok === true, "the audit chain still verifies after the crash");
} catch (error) {
  report(false, "chaos test ran", `\n    ${error}`);
} finally {
  stop();
}

process.exit(failed ? 1 : 0);
