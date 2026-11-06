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

/** A refund amount must be a real, positive number of dollars. */
export function isValidAmount(amount: unknown): amount is number {
  return typeof amount === "number" && Number.isFinite(amount) && amount > 0;
}

/**
 * null means "no amount stated", which a person must look at. Anything else
 * that is not a finite positive number throws: NaN or a string would make every
 * comparison below false and skip the approval.
 */
export function evaluateRefund(amount: number | null): PolicyDecision {
  if (amount !== null && !isValidAmount(amount)) {
    throw new RangeError("invalid_amount");
  }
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
