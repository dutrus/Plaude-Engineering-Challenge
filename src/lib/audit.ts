import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { makeEntry, verifyChain, type AuditEntry, type ChainCheck } from "./audit-chain.ts";

/**
 * Disk side of the audit log: one JSON object per line, append only.
 *
 * Honest limits: a file is fine for a demo and for one server. In production
 * this goes to an append-only store (a table with no UPDATE/DELETE grants, or
 * WORM object storage) and the hash chain is anchored somewhere outside the
 * app, since whoever can rewrite the whole file can rebuild the whole chain.
 */

const logPath = () =>
  process.env.AUDIT_LOG_PATH ?? join(process.cwd(), ".data", "audit.jsonl");

const g = globalThis as unknown as {
  __auditQueue?: Promise<unknown>;
  __auditSummary?: { stamp: string; summary: { count: number; check: ChainCheck } };
};

export function readAudit(): AuditEntry[] {
  const file = logPath();
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as AuditEntry);
}

/** Appends are serialized so two writers never fork the chain. */
export function appendAudit(
  runId: string,
  type: string,
  data: Record<string, unknown>,
): Promise<AuditEntry> {
  const job = (g.__auditQueue ?? Promise.resolve()).then(() => {
    const file = logPath();
    mkdirSync(dirname(file), { recursive: true });
    const entries = readAudit();
    const entry = makeEntry(entries.at(-1) ?? null, { runId, type, data });
    appendFileSync(file, JSON.stringify(entry) + "\n");
    return entry;
  });
  g.__auditQueue = job.catch(() => undefined);
  return job;
}

export function recentRequestsBy(customerId: string, withinMs: number): number {
  const since = Date.now() - withinMs;
  return readAudit().filter(
    (e) =>
      e.type === "run_started" &&
      e.data.customerId === customerId &&
      Date.parse(e.ts) >= since,
  ).length;
}

export function findRefundByKey(key: string): AuditEntry | undefined {
  return readAudit().find((e) => e.type === "refund_issued" && e.data.key === key);
}

/**
 * The refund already issued under this idempotency key, or null. A retried
 * step gets the same refund back, but only if it asks for the same order and
 * amount: anything else is a different refund wearing a reused key, and it
 * throws instead of paying or pretending to.
 */
export function reusableRefund(
  key: string,
  input: { orderId: string; amount: number },
): { refundId: string } | null {
  const done = findRefundByKey(key);
  if (!done) return null;
  if (done.data.orderId !== input.orderId || done.data.amount !== input.amount) {
    throw new Error("idempotency_mismatch");
  }
  return { refundId: String(done.data.refundId) };
}

/**
 * Count and chain check, for the public summary. Recomputed only when the
 * file changes (size or modification time), so polling it costs a stat call.
 */
export function auditSummary(): { summary: { count: number; check: ChainCheck }; cached: boolean } {
  const file = logPath();
  const stamp = existsSync(file) ? `${file}:${statSync(file).size}:${statSync(file).mtimeMs}` : `${file}:none`;
  if (g.__auditSummary?.stamp === stamp) return { summary: g.__auditSummary.summary, cached: true };
  const entries = readAudit();
  const summary = { count: entries.length, check: verifyChain(entries) };
  g.__auditSummary = { stamp, summary };
  return { summary, cached: false };
}

/** True if a person ever rejected a refund for this order. */
export function wasRejected(orderId: string): boolean {
  return readAudit().some(
    (e) => e.type === "refund_blocked" && e.data.orderId === orderId && e.data.because === "rejected",
  );
}

/**
 * Money already refunded for this order, to anyone, from the log. Not per
 * customer: the customer id comes from the browser, so counting per customer
 * let a new id start the count again.
 */
export function refundedFor(orderId: string): number {
  return readAudit()
    .filter((e) => e.type === "refund_issued" && e.data.orderId === orderId)
    .reduce((sum, e) => sum + Number(e.data.amount ?? 0), 0);
}
