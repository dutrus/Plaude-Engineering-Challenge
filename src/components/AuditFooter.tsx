"use client";

import { useEffect, useState } from "react";
import { fmt, type Dict } from "@/lib/copy";

type Summary = {
  count: number;
  check: { ok: true; count: number } | { ok: false; brokenAt: number };
};

/** Shows whether the audit chain still verifies, and lets you download it. */
export function AuditFooter({ d, refresh }: { d: Dict; refresh: unknown }) {
  const [summary, setSummary] = useState<Summary | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/audit?summary=1")
      .then((r) => r.json())
      .then((s: Summary) => !cancelled && setSummary(s))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  const text = !summary
    ? ""
    : !summary.check.ok
      ? fmt(d.auditBroken, { at: String(summary.check.brokenAt) })
      : summary.count === 0
        ? d.auditEmpty
        : fmt(d.auditIntact, { count: String(summary.count) });

  const broken = summary ? !summary.check.ok : false;

  return (
    <div className="audit">
      <span className={`audit__state${broken ? " audit__state--bad" : ""}`}>
        <strong>{d.auditTitle}:</strong> {text}
      </span>
      <a className="audit__link" href="/api/audit?format=csv">
        {d.auditDownload}
      </a>
    </div>
  );
}
