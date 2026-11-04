"use client";

import { fmt, money, riskFactorLabel, toolLabel, type Dict } from "@/lib/copy";
import type { Entry } from "@/lib/run-state";
import { ApprovalEntry } from "./ApprovalEntry";

type Props = {
  d: Dict;
  entries: Entry[];
  onDecide: (token: string, decision: "approved" | "rejected") => void;
};

function nodeClass(e: Entry): string {
  switch (e.kind) {
    case "tool":
      return e.status;
    case "approval":
      return e.status === "pending"
        ? "held"
        : e.status === "approved"
          ? "ok"
          : "error";
    case "risk":
      return e.level === "high" ? "mark-alert" : "mark";
    case "policy":
      return "mark";
    case "guardrail":
      return "mark-alert";
  }
}

function isHold(e: Entry): boolean {
  return (
    (e.kind === "tool" && e.status === "held") ||
    (e.kind === "approval" && e.status === "pending")
  );
}

function argsLine(args: Record<string, string | number>): string {
  return Object.entries(args)
    .map(([k, v]) => `${k}=${v}`)
    .join("  ");
}

export function Ledger({ d, entries, onDecide }: Props) {
  return (
    <section className="panel ledger" aria-labelledby="ledger-title">
      <h2 id="ledger-title" className="ledger__title">
        {d.ledgerTitle}
      </h2>

      {entries.length === 0 ? (
        <p className="ledger__empty">{d.ledgerEmpty}</p>
      ) : (
        <ol className="rail">
          {entries.map((e) => (
            <li
              key={`${e.kind}-${e.id}`}
              className={`entry${isHold(e) ? " entry--hold" : ""}`}
            >
              <span className={`node node--${nodeClass(e)}`} aria-hidden="true" />

              {e.kind === "tool" && (
                <>
                  <div className="entry__title">{toolLabel(d, e.name)}</div>
                  <div className="entry__meta">{argsLine(e.args)}</div>
                  {e.summary && (
                    <div
                      className={`entry__text${e.status === "error" ? " entry__text--bad" : ""}`}
                    >
                      {e.summary}
                    </div>
                  )}
                </>
              )}

              {e.kind === "policy" && (
                <>
                  <div className="entry__title">{d.policyTitle}</div>
                  <div className="entry__text">
                    {e.amount === null
                      ? d.policyVague
                      : fmt(
                          e.requiresApproval
                            ? e.approvals > 1
                              ? d.policyNeedsTwo
                              : d.policyNeeds
                            : d.policyOk,
                          {
                            amount: money(e.amount),
                            limit: money(e.limit),
                          },
                        )}
                  </div>
                </>
              )}

              {e.kind === "risk" && (
                <>
                  <div className="entry__title">
                    {d.riskTitle}:{" "}
                    <span className={`risk risk--${e.level}`}>
                      {e.level === "high"
                        ? d.riskHigh
                        : e.level === "medium"
                          ? d.riskMedium
                          : d.riskLow}{" "}
                      ({e.score}/100)
                    </span>
                  </div>
                  <div className="entry__text">
                    {e.factors.length
                      ? e.factors.map((f) => riskFactorLabel(d, f)).join(", ")
                      : d.riskNone}
                    . {d.riskNote}
                  </div>
                </>
              )}

              {e.kind === "guardrail" && (
                <>
                  <div className="entry__title">{d.guardrailTitle}</div>
                  <div className="entry__text">{d.guardrail}</div>
                </>
              )}

              {e.kind === "approval" && (
                <ApprovalEntry d={d} entry={e} onDecide={onDecide} />
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
