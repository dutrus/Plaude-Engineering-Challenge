import type {
  AgentEvent,
  ApprovalReason,
  Decision,
  Outcome,
  RiskFactor,
  RiskLevel,
  ToolArgs,
  ToolName,
} from "./events";

export type ChatMessage = {
  id: string;
  role: "customer" | "agent";
  text: string;
};

export type Entry =
  | {
      kind: "tool";
      id: string;
      name: ToolName;
      args: ToolArgs;
      status: "running" | "held" | "ok" | "error";
      summary?: string;
    }
  | {
      kind: "policy";
      id: string;
      amount: number | null;
      limit: number;
      requiresApproval: boolean;
      approvals: number;
    }
  | { kind: "guardrail"; id: string }
  | {
      kind: "risk";
      id: string;
      score: number;
      level: RiskLevel;
      factors: RiskFactor[];
    }
  | {
      kind: "approval";
      id: string;
      ref: string;
      /** Only while Slack is not connected: the in-app buttons need it. */
      token?: string;
      amount: number | null;
      total: number | null;
      orderId: string | null;
      reason: ApprovalReason;
      expiresAt: number;
      step: number;
      of: number;
      escalated: boolean;
      status: "pending" | Decision | "ignored";
      by?: string;
    };

export type Phase = "idle" | "working" | "waiting" | "done";

export type RunState = {
  messages: ChatMessage[];
  entries: Entry[];
  phase: Phase;
  outcome?: Outcome;
  failed: boolean;
  runId?: string;
};

export const initialState: RunState = {
  messages: [],
  entries: [],
  phase: "idle",
  failed: false,
};

export type Action =
  | { type: "user_message"; id: string; text: string }
  | { type: "customer_note"; id: string; text: string }
  | { type: "agent_note"; id: string; text: string }
  | { type: "event"; event: AgentEvent; id: string }
  | { type: "stream_end" }
  | { type: "failed" };

export function reducer(state: RunState, action: Action): RunState {
  switch (action.type) {
    case "user_message":
      return {
        ...state,
        messages: [
          ...state.messages,
          { id: action.id, role: "customer", text: action.text },
        ],
        entries: [],
        phase: "working",
        outcome: undefined,
        failed: false,
        runId: undefined,
      };

    // Customer writes while a run is in flight: add to the thread, keep the run.
    case "customer_note":
      return {
        ...state,
        messages: [
          ...state.messages,
          { id: action.id, role: "customer", text: action.text },
        ],
      };

    case "agent_note":
      return {
        ...state,
        messages: [
          ...state.messages,
          { id: action.id, role: "agent", text: action.text },
        ],
      };

    case "event":
      return applyEvent(state, action.event, action.id);

    case "stream_end":
      return state.phase === "working" || state.phase === "waiting"
        ? { ...state, phase: "done" }
        : state;

    case "failed":
      return { ...state, phase: "done", failed: true };
  }
}

function applyEvent(state: RunState, e: AgentEvent, id: string): RunState {
  switch (e.type) {
    case "run_started":
      return { ...state, runId: e.runId };

    case "message":
      return {
        ...state,
        messages: [...state.messages, { id, role: "agent", text: e.text }],
      };

    case "tool_start":
      return {
        ...state,
        entries: [
          ...state.entries,
          { kind: "tool", id: e.id, name: e.name, args: e.args, status: "running" },
        ],
      };

    case "tool_result":
      return {
        ...state,
        entries: state.entries.map((x) =>
          x.kind === "tool" && x.id === e.id
            ? { ...x, status: e.ok ? "ok" : "error", summary: e.summary }
            : x,
        ),
      };

    case "policy":
      return {
        ...state,
        entries: [
          ...state.entries,
          {
            kind: "policy",
            id: e.id,
            amount: e.amount,
            limit: e.limit,
            requiresApproval: e.requiresApproval,
            approvals: e.approvals,
          },
        ],
      };

    case "guardrail":
      return {
        ...state,
        entries: [...state.entries, { kind: "guardrail", id: e.id }],
      };

    case "risk":
      return {
        ...state,
        entries: [
          ...state.entries,
          {
            kind: "risk",
            id: e.id,
            score: e.score,
            level: e.level,
            factors: e.factors,
          },
        ],
      };

    case "approval_note":
      return {
        ...state,
        entries: state.entries.map((x) =>
          x.kind === "approval" && x.ref === e.ref
            ? e.kind === "escalated"
              ? { ...x, escalated: true }
              : { ...x, status: "ignored" as const }
            : x,
        ),
      };

    case "approval_requested":
      return {
        ...state,
        phase: "waiting",
        entries: [
          ...holdRunningTools(state.entries, true),
          {
            kind: "approval",
            id: e.id,
            ref: e.ref,
            token: e.token,
            amount: e.amount,
            total: e.total,
            orderId: e.orderId,
            reason: e.reason,
            expiresAt: e.expiresAt,
            step: e.step,
            of: e.of,
            escalated: false,
            status: "pending",
          },
        ],
      };

    case "approval_resolved":
      return {
        ...state,
        phase: "working",
        entries: holdRunningTools(
          state.entries.map((x) =>
            x.kind === "approval" && x.ref === e.ref
              ? { ...x, status: e.decision, by: e.by }
              : x,
          ),
          false,
        ),
      };

    case "done":
      return { ...state, phase: "done", outcome: e.outcome };

    case "error":
      return { ...state, phase: "done", failed: true };
  }
}

/** While a person decides, the tool that asked is "held", not "running". */
function holdRunningTools(entries: Entry[], hold: boolean): Entry[] {
  return entries.map((x) => {
    if (x.kind !== "tool") return x;
    if (hold && x.status === "running") return { ...x, status: "held" };
    if (!hold && x.status === "held") return { ...x, status: "running" };
    return x;
  });
}
