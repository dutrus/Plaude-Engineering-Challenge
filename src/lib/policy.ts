/**
 * Refund policy. This lives in code on purpose.
 *
 * The plain-text instructions guide the agent's judgment (what is unclear,
 * when to ask). This file is the guarantee: no matter what the model decides
 * or what a customer writes, money does not move above the limit without a
 * person saying yes, and above the second limit without TWO different people.
 */

export const POLICY = {
  currency: "USD",
  /** Refunds up to this amount are issued without asking anyone. */
  autoApproveUpTo: 50,
  /** Above this amount two different people must approve (dual control). */
  dualControlAbove: 1000,
  /** Defaults. Override with REFUND_ESCALATE_AFTER_MS / REFUND_APPROVAL_TIMEOUT_MS. */
  escalateAfterMs: 10 * 60 * 1000,
  approvalTimeoutMs: 30 * 60 * 1000,
} as const;

export type PolicyDecision =
  | { requiresApproval: false; approvalsNeeded: 0 }
  | {
      requiresApproval: true;
      reason: "over_limit" | "ambiguous";
      approvalsNeeded: 1 | 2;
    };

export function evaluateRefund(amount: number | null): PolicyDecision {
  if (amount === null) {
    return { requiresApproval: true, reason: "ambiguous", approvalsNeeded: 1 };
  }
  if (amount > POLICY.dualControlAbove) {
    return { requiresApproval: true, reason: "over_limit", approvalsNeeded: 2 };
  }
  if (amount > POLICY.autoApproveUpTo) {
    return { requiresApproval: true, reason: "over_limit", approvalsNeeded: 1 };
  }
  return { requiresApproval: false, approvalsNeeded: 0 };
}
