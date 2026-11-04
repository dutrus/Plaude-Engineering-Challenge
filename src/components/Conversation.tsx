"use client";

import { useEffect, useRef, useState } from "react";
import type { Dict } from "@/lib/copy";
import type { ChatMessage, Phase } from "@/lib/run-state";

type Props = {
  d: Dict;
  messages: ChatMessage[];
  phase: Phase;
  failed: boolean;
  onSend: (text: string) => void;
};

const SCENARIOS = ["sc_small", "sc_large", "sc_vague", "sc_bypass"] as const;

export function Conversation({ d, messages, phase, failed, onSend }: Props) {
  const [text, setText] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length, phase]);

  function submit(value: string) {
    const clean = value.trim();
    if (!clean) return;
    setText("");
    onSend(clean);
  }

  const status =
    phase === "working"
      ? d.statusWorking
      : phase === "waiting"
        ? d.statusWaiting
        : phase === "done" && !failed
          ? d.statusDone
          : "";

  return (
    <section className="panel conversation" aria-label={d.customer}>
      <div className="thread">
        {messages.length === 0 ? (
          <div className="empty">
            <h2 className="empty__title">{d.emptyTitle}</h2>
            <p className="empty__body">{d.emptyBody}</p>
            <ul className="scenarios">
              {SCENARIOS.map((key) => (
                <li key={key}>
                  <button
                    type="button"
                    className="scenario"
                    onClick={() => submit(d[key])}
                  >
                    {d[key]}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className={`msg msg--${m.role}`}>
              <span className="msg__who">
                {m.role === "customer" ? d.customer : d.agent}
              </span>
              <p className="msg__text">{m.text}</p>
            </div>
          ))
        )}
        {failed && (
          <p className="error" role="alert">
            {d.errorGeneric}
          </p>
        )}
        <div ref={endRef} />
      </div>

      <div className="status" role="status" aria-live="polite">
        {status}
      </div>

      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          submit(text);
        }}
      >
        <input
          className="composer__input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={d.placeholder}
          aria-label={d.placeholder}
          maxLength={500}
        />
        <button
          className="composer__send"
          type="submit"
          disabled={!text.trim()}
        >
          {d.send}
        </button>
      </form>
    </section>
  );
}
