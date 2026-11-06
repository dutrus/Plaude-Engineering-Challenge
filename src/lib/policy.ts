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
      reason: "over_limit" | "ambiguous" | "previously_rejected";
      approvalsNeeded: 1 | 2;
    };

/**
 * A refund amount must be a real, positive number of dollars and cents:
 * no fractions of a cent. The tolerance absorbs floating point (0.29 * 100
 * is 28.999999999999996), not real extra decimals.
 */
export function isValidAmount(amount: unknown): amount is number {
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) return false;
  const cents = amount * 100;
  return Math.abs(cents - Math.round(cents)) < 1e-6;
}

/**
 * null means "no amount stated", which a person must look at. Anything else
 * that is not a finite positive number throws: NaN or a string would make every
 * comparison below false and skip the approval.
 *
 * rejectedBefore: a person already rejected a refund for this order. From
 * then on every refund for it needs a person, whatever the amount, so a
 * rejected $800 cannot come back as $30 that goes out alone.
 */
export function evaluateRefund(
  amount: number | null,
  context: { rejectedBefore?: boolean } = {},
): PolicyDecision {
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
  if (context.rejectedBefore) {
    return { requiresApproval: true, reason: "previously_rejected", approvalsNeeded: 1 };
  }
  return { requiresApproval: false, approvalsNeeded: 0 };
}
