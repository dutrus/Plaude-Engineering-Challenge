"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { AuditFooter } from "@/components/AuditFooter";
import { Conversation } from "@/components/Conversation";
import { Ledger } from "@/components/Ledger";
import { copy as d } from "@/lib/copy";
import type { AgentEvent } from "@/lib/events";
import { initialState, reducer } from "@/lib/run-state";

let counter = 0;
const uid = () => `${Date.now().toString(36)}-${(counter++).toString(36)}`;

export default function Page() {
  const [state, dispatch] = useReducer(reducer, initialState);

  const [live, setLive] = useState(false);
  // One id per browser session. The risk signals use it to spot repeated requests.
  const customerId = useRef<string>("");
  if (!customerId.current) customerId.current = `cust-${Math.random().toString(36).slice(2, 10)}`;

  useEffect(() => {
    fetch("/api/status")
      .then((r) => r.json())
      .then((s: { brain?: string }) => setLive(s.brain !== "demo"))
      .catch(() => {});
  }, []);

  const startRun = useCallback(
    async (text: string) => {
      dispatch({ type: "user_message", id: uid(), text });
      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: text, customerId: customerId.current }),
        });
        if (!res.ok || !res.body) throw new Error("bad_response");

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let newline: number;
          while ((newline = buffer.indexOf("\n")) >= 0) {
            const line = buffer.slice(0, newline).trim();
            buffer = buffer.slice(newline + 1);
            if (line) {
              dispatch({
                type: "event",
                id: uid(),
                event: JSON.parse(line) as AgentEvent,
              });
            }
          }
        }
        dispatch({ type: "stream_end" });
      } catch {
        dispatch({ type: "failed" });
      }
    },
    [],
  );

  // The customer can write at any time. While a run is working or waiting for
  // a person, the message goes to /api/followup and is answered from the run's
  // real state. If the run already ended, it starts a new one.
  const send = useCallback(
    async (text: string) => {
      const live = state.phase === "working" || state.phase === "waiting";
      if (!live || !state.runId) {
        void startRun(text);
        return;
      }
      dispatch({ type: "customer_note", id: uid(), text });
      try {
        const res = await fetch("/api/followup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ runId: state.runId, message: text }),
        });
        const data = (await res.json()) as {
          active?: boolean;
          reply?: string;
        };
        if (data.active && data.reply) {
          dispatch({ type: "agent_note", id: uid(), text: data.reply });
        } else if (!data.active) {
          void startRun(text);
        }
      } catch {
        dispatch({ type: "failed" });
      }
    },
    [state.phase, state.runId, startRun],
  );

  const entriesRef = useRef(state.entries);
  entriesRef.current = state.entries;

  const decide = useCallback(
    async (token: string, decision: "approved" | "rejected") => {
      // Two approvals need two different people, so the demo reviewers are
      // numbered by approval step.
      const entry = entriesRef.current.find(
        (x) => x.kind === "approval" && x.token === token,
      );
      const step = entry && entry.kind === "approval" ? entry.step : 1;
      const by = entry && entry.kind === "approval" && entry.of > 1 ? `${d.reviewerName} ${step}` : d.reviewerName;
      try {
        await fetch("/api/mock-decision", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token, decision, by }),
        });
      } catch {
        // The stream keeps the real state; a failed click just does nothing.
      }
    },
    [],
  );

  return (
    <div className="shell">
      <header className="top">
        <div>
          <h1 className="top__name">{d.appName}</h1>
          <p className="top__tagline">{d.appTagline}</p>
        </div>
        <div className="top__tools">
          <span className="badge" title={live ? d.badgeLiveHint : d.badgeSimHint}>
            <span className="badge__dot" aria-hidden="true" />
            {live ? d.badgeLive : d.badgeSim}
          </span>
        </div>
      </header>

      <main className="grid">
        <Conversation
          d={d}
          messages={state.messages}
          phase={state.phase}
          failed={state.failed}
          onSend={send}
        />
        <div className="side">
          <Ledger d={d} entries={state.entries} onDecide={decide} />
          <AuditFooter d={d} refresh={state.phase === "done" ? state.messages.length : 0} />
        </div>
      </main>
    </div>
  );
}
