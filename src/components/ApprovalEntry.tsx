"use client";

import { useEffect, useState } from "react";
import { fmt, money, reasonLabel, type Dict } from "@/lib/copy";
import type { Entry } from "@/lib/run-state";

type Approval = Extract<Entry, { kind: "approval" }>;

type Props = {
  d: Dict;
  entry: Approval;
  onDecide: (token: string, decision: "approved" | "rejected") => void;
};

function useRemaining(expiresAt: number, active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return Math.max(0, expiresAt - now);
}

function clock(ms: number) {
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function ApprovalEntry({ d, entry, onDecide }: Props) {
  const pending = entry.status === "pending";
  const remaining = useRemaining(entry.expiresAt, pending);
  const by = entry.by ?? d.reviewerName;

  const resolved =
    entry.status === "approved"
      ? fmt(d.resolvedApproved, { by })
      : entry.status === "rejected"
        ? fmt(d.resolvedRejected, { by })
        : entry.status === "timeout"
          ? d.resolvedTimeout
          : entry.status === "ignored"
            ? d.approvalIgnored
            : "";

  return (
    <div className="approval">
      <div className="entry__title">
        {entry.of > 1
          ? fmt(d.approvalStepTitle, {
              step: String(entry.step),
              of: String(entry.of),
            })
          : d.approvalTitle}
      </div>
      {entry.escalated && pending && (
        <p className="escalated" role="status">
          {d.approvalEscalated}
        </p>
      )}

      {pending ? (
        <p className="hold" role="status">
          <span className="hold__dot" aria-hidden="true" />
          <span>
            {d.approvalWaiting}.{" "}
            <span className="hold__time">
              {fmt(d.approvalCountdown, { time: clock(remaining) })}
            </span>
          </span>
        </p>
      ) : (
        <p className={`resolved resolved--${entry.status}`}>{resolved}</p>
      )}

      <div className="slack">
        <div className="slack__head">
          <span className="slack__avatar" aria-hidden="true">
            R
          </span>
          <div>
            <div className="slack__name">Refund Desk</div>
            <div className="slack__channel">{d.slackChannel}</div>
          </div>
        </div>

        <dl className="slack__fields">
          <div>
            <dt>{d.fieldAmount}</dt>
            <dd>
              {entry.amount === null ? d.noAmount : money(entry.amount)}
            </dd>
          </div>
          {entry.total !== null && entry.total !== entry.amount && (
            <div>
              <dt>{d.fieldTotal}</dt>
              <dd>{money(entry.total)}</dd>
            </div>
          )}
          <div>
            <dt>{d.fieldOrder}</dt>
            <dd>{entry.orderId ? `#${entry.orderId}` : d.noOrder}</dd>
          </div>
          <div className="slack__wide">
            <dt>{d.fieldReason}</dt>
            <dd>{reasonLabel(d, entry.reason)}</dd>
          </div>
        </dl>

        {entry.token ? (
          <>
            <div className="slack__actions">
              <button
                type="button"
                className="btn btn--approve"
                disabled={!pending}
                onClick={() => entry.token && onDecide(entry.token, "approved")}
              >
                {d.slackApprove}
              </button>
              <button
                type="button"
                className="btn btn--reject"
                disabled={!pending}
                onClick={() => entry.token && onDecide(entry.token, "rejected")}
              >
                {d.slackReject}
              </button>
            </div>
            <p className="slack__note">{d.slackNote}</p>
          </>
        ) : (
          <p className="slack__note">{d.slackOnly}</p>
        )}
      </div>
    </div>
  );
}
