import { isAuditEntry, verifyChain } from "@/lib/audit-chain";
import { rateLimited, readJsonCapped } from "@/lib/request-guard";

export const dynamic = "force-dynamic";

/**
 * Checks any list of entries, not just the server's own file. That is how
 * an auditor (or a test) proves that an edited copy no longer verifies.
 * It only says whether the list is consistent with itself: it does not
 * compare it with the server's own log (see the README).
 */
export async function POST(req: Request) {
  const limited = rateLimited(req, "verify");
  if (limited) return limited;
  const read = await readJsonCapped(req, 5 * 1024 * 1024);
  if (!read.ok) return read.response;
  const body = read.body as { entries?: unknown } | null;
  if (!Array.isArray(body?.entries)) {
    return Response.json({ error: "entries_required" }, { status: 400 });
  }
  const bad = body.entries.findIndex((e) => !isAuditEntry(e));
  if (bad >= 0) {
    return Response.json({ error: "bad_entry", at: bad + 1 }, { status: 400 });
  }
  return Response.json(verifyChain(body.entries));
}
