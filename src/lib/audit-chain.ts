import { createHash } from "node:crypto";

/**
 * A tamper-evident log. Every entry stores the hash of the one before it, so
 * editing, deleting or reordering any line breaks every hash that follows.
 * This file is pure (no disk), so the same check runs in the app, in the
 * API and in the tests.
 */

export type AuditEntry = {
  seq: number;
  ts: string;
  runId: string;
  type: string;
  data: Record<string, unknown>;
  prevHash: string;
  hash: string;
};

export const GENESIS_HASH = "0".repeat(64);

/** JSON with sorted keys, so the same data always hashes the same. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    return (
      "{" +
      Object.keys(o)
        .filter((k) => o[k] !== undefined)
        .sort()
        .map((k) => JSON.stringify(k) + ":" + canonical(o[k]))
        .join(",") +
      "}"
    );
  }
  return JSON.stringify(value) ?? "null";
}

export function hashEntry(e: Omit<AuditEntry, "hash">): string {
  return createHash("sha256").update(canonical(e)).digest("hex");
}

export function makeEntry(
  prev: Pick<AuditEntry, "seq" | "hash"> | null,
  input: { runId: string; type: string; data: Record<string, unknown>; ts?: string },
): AuditEntry {
  const base = {
    seq: prev ? prev.seq + 1 : 1,
    ts: input.ts ?? new Date().toISOString(),
    runId: input.runId,
    type: input.type,
    data: input.data,
    prevHash: prev ? prev.hash : GENESIS_HASH,
  };
  return { ...base, hash: hashEntry(base) };
}

const HASH = /^[0-9a-f]{64}$/;

/** True if `e` has the shape of an audit entry. Checked before the chain. */
export function isAuditEntry(e: unknown): e is AuditEntry {
  if (!e || typeof e !== "object" || Array.isArray(e)) return false;
  const x = e as Record<string, unknown>;
  return (
    Number.isInteger(x.seq) &&
    (x.seq as number) >= 1 &&
    typeof x.ts === "string" &&
    typeof x.runId === "string" &&
    typeof x.type === "string" &&
    !!x.data &&
    typeof x.data === "object" &&
    !Array.isArray(x.data) &&
    typeof x.prevHash === "string" &&
    HASH.test(x.prevHash) &&
    typeof x.hash === "string" &&
    HASH.test(x.hash)
  );
}

export type ChainCheck =
  | { ok: true; count: number }
  | { ok: false; brokenAt: number; reason: "bad_hash" | "bad_link" | "bad_seq" };

export function verifyChain(entries: AuditEntry[]): ChainCheck {
  let prevHash = GENESIS_HASH;
  for (let i = 0; i < entries.length; i++) {
    const { hash, ...rest } = entries[i];
    if (rest.seq !== i + 1) return { ok: false, brokenAt: i + 1, reason: "bad_seq" };
    if (rest.prevHash !== prevHash) return { ok: false, brokenAt: i + 1, reason: "bad_link" };
    if (hashEntry(rest) !== hash) return { ok: false, brokenAt: i + 1, reason: "bad_hash" };
    prevHash = hash;
  }
  return { ok: true, count: entries.length };
}
