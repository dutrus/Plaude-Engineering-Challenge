import { createHash, timingSafeEqual } from "node:crypto";
import { auditSummary, readAudit } from "@/lib/audit";
import { verifyChain } from "@/lib/audit-chain";

export const dynamic = "force-dynamic";

/**
 * The audit log, readable by people who need to check what the agent did.
 *   /api/audit                 entries and chain check (JSON)
 *   /api/audit?runId=...       only one run (the chain check stays global)
 *   /api/audit?summary=1       count and chain check only
 *   /api/audit?format=csv      spreadsheet export
 *
 * It holds customer messages and approver names, so everything but the
 * summary needs the admin token: `Authorization: Bearer <AUDIT_ADMIN_TOKEN>`.
 * With no AUDIT_ADMIN_TOKEN set, nobody can read it. The summary (a count and
 * whether the chain verifies) has no personal data and stays public.
 */
function isAdmin(req: Request): boolean {
  const expected = process.env.AUDIT_ADMIN_TOKEN;
  const given = req.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
  if (!expected || !given) return false;
  // Hash both sides so the comparison takes the same time whatever the length.
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

export function GET(req: Request) {
  const url = new URL(req.url);

  if (url.searchParams.get("summary")) {
    const { summary, cached } = auditSummary();
    return Response.json(summary, { headers: { "x-audit-summary": cached ? "cached" : "fresh" } });
  }
  if (!isAdmin(req)) {
    return Response.json({ error: "admin_token_required" }, { status: 401 });
  }
  const all = readAudit();
  const check = verifyChain(all);

  const runId = url.searchParams.get("runId");
  const entries = runId ? all.filter((e) => e.runId === runId) : all;

  if (url.searchParams.get("format") === "csv") {
    // Every cell is quoted, and a cell that a spreadsheet would run as a
    // formula (=, +, -, @, tab, return) gets a leading apostrophe.
    const esc = (v: unknown) => {
      const text = String(v ?? "");
      const safe = /^[=+\-@\t\r]/.test(text) ? "'" + text : text;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const rows = [
      ["seq", "timestamp", "run", "event", "by", "data", "hash"].join(","),
      ...entries.map((e) =>
        [e.seq, e.ts, e.runId, e.type, e.data.by, JSON.stringify(e.data), e.hash]
          .map(esc)
          .join(","),
      ),
    ];
    return new Response(rows.join("\n"), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="refund-desk-audit.csv"',
      },
    });
  }

  return Response.json({ entries, check });
}
