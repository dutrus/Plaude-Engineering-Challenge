/**
 * The contract between the agent and the screen.
 *
 * The agent streams these events as newline-delimited JSON. The UI only knows
 * this file, so swapping the agent does not change the UI.
 */

export type ToolName = "lookupOrder" | "issueRefund" | "requestHumanInput";

export type ApprovalReason = "over_limit" | "ambiguous" | "previously_rejected";

export type Decision = "approved" | "rejected" | "timeout";

export type Outcome = "refunded" | "declined" | "escalated" | "answered";

export type RiskLevel = "low" | "medium" | "high";

export type RiskCode = "velocity" | "bypass" | "delivered" | "high_amount";

export type RiskFactor = { code: RiskCode; n?: number };

export type ToolArgs = Record<string, string | number>;

export type AgentEvent =
  | { type: "run_started"; runId: string }
  | {
      type: "message";
      role: "agent";
      text: string;
      /** The model could not translate this notice, so it went out in English. */
      fallback?: true;
    }
  | { type: "tool_start"; id: string; name: ToolName; args: ToolArgs }
  | { type: "tool_result"; id: string; ok: boolean; summary: string }
  | {
      type: "policy";
      id: string;
      amount: number | null;
      requiresApproval: boolean;
      /** How many different people must approve (0, 1 or 2). */
      approvals: number;
    }
  | { type: "guardrail"; id: string }
  | {
      type: "approval_requested";
      id: string;
      /** Names this approval for the screen. Not enough to answer it. */
      ref: string;
      /**
       * What answers it. Only sent while Slack is not connected, for the
       * in-app buttons; with Slack connected it only goes to Slack.
       */
      token?: string;
      amount: number | null;
      /** The order's refunded total if this one goes out (null when no amount). */
      total: number | null;
      orderId: string | null;
      reason: ApprovalReason;
      expiresAt: number;
      /** Which approval this is (1 of 2 for large amounts). */
      step: number;
      of: number;
    }
  | { type: "approval_note"; ref: string; kind: "escalated" | "same_approver" }
  | { type: "approval_resolved"; ref: string; decision: Decision; by?: string }
  | {
      type: "risk";
      id: string;
      score: number;
      level: RiskLevel;
      factors: RiskFactor[];
    }
  | { type: "done"; outcome: Outcome }
  | {
      type: "error";
      /** "model_busy" means rate limit, quota or overload: trying later can work. */
      message: string;
      retryAfterMs?: number;
    };
