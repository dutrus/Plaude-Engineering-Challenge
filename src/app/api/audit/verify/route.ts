import { verifyChain, type AuditEntry } from "@/lib/audit-chain";

export const dynamic = "force-dynamic";

/**
 * Checks any list of entries, not just the server's own file. That is how
 * an auditor (or a test) proves that an edited copy no longer verifies.
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as {
    entries?: AuditEntry[];
  } | null;
  if (!Array.isArray(body?.entries)) {
    return Response.json({ error: "entries_required" }, { status: 400 });
  }
  return Response.json(verifyChain(body.entries));
}
