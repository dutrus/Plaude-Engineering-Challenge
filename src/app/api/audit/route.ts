import { readAudit } from "@/lib/audit";
import { verifyChain } from "@/lib/audit-chain";

export const dynamic = "force-dynamic";

/**
 * The audit log, readable by people who need to check what the agent did.
 *   /api/audit                 entries and chain check (JSON)
 *   /api/audit?runId=...       only one run (the chain check stays global)
 *   /api/audit?summary=1       count and chain check only
 *   /api/audit?format=csv      spreadsheet export
 *
 * It exposes customer messages and approver names, so in production put it
 * behind the same login as the rest of the back office.
 */
export function GET(req: Request) {
  const url = new URL(req.url);
  const all = readAudit();
  const check = verifyChain(all);

  if (url.searchParams.get("summary")) {
    return Response.json({ count: all.length, check });
  }

  const runId = url.searchParams.get("runId");
  const entries = runId ? all.filter((e) => e.runId === runId) : all;

  if (url.searchParams.get("format") === "csv") {
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = [
      ["seq", "timestamp", "run", "event", "by", "data", "hash"].join(","),
      ...entries.map((e) =>
        [
          e.seq,
          e.ts,
          e.runId,
          e.type,
          esc(e.data.by),
          esc(JSON.stringify(e.data)),
          e.hash,
        ].join(","),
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
