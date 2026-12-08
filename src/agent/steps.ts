import { FatalError, getWritable } from "workflow";
import { type CustomerLanguage, detectLanguage, translateNotice } from "@/agent/localize";
import { appendAudit, recentRequestsBy, refundedFor, reusableRefund, wasRejected } from "@/lib/audit";
import type { AgentEvent, ApprovalReason } from "@/lib/events";
import { withOrderLock } from "@/lib/order-lock";
import { getOrder, normalizeOrderId } from "@/lib/orders";
import { evaluateRefund, isValidAmount, POLICY } from "@/lib/policy";
import { assessRisk } from "@/lib/risk";
import { devApproverEnabled } from "@/lib/dev-approver";
import { testSwitch } from "@/lib/test-switch";
import {
  closeApprovalMessage,
  postApproval,
  slackConfigured,
} from "@/lib/slack";

/**
 * Steps: the parts that touch the outside world. Each one is saved when it
 * finishes, so a restart never repeats a refund that already went out.
 */

/** Everything the screen shows travels on one named stream. */
export async function emit(event: AgentEvent) {
  "use step";
  // Evals only (evals:modes): makes the screen update fail right after a
  // refund went out, to check the log still says it went out. Off by
  // default, and always off in a production build.
  if (
    testSwitch("EVAL_FAULT_AFTER_REFUND") === "1" &&
    event.type === "tool_result" &&
    event.ok &&
    /issued/.test(event.summary)
  ) {
    throw new FatalError("eval_fault_after_refund");
  }
  const writer = getWritable<AgentEvent>({ namespace: "events" }).getWriter();
  try {
    await writer.write(event);
  } finally {
    writer.releaseLock();
  }
}

export async function closeEvents() {
  "use step";
  await getWritable<AgentEvent>({ namespace: "events" }).close();
}

/** The customer's language. The workflow asks once per run and reuses it. */
export async function customerLanguage(customerMessage: string): Promise<CustomerLanguage> {
  "use step";
  return detectLanguage(customerMessage);
}

/** A fixed notice from our code, in the language the customer wrote in. */
export async function customerNotice(english: string, language: CustomerLanguage) {
  "use step";
  return translateNotice(english, language);
}

/** Read once per run, so replays see the same timings. Shortened in tests. */
export async function getTimings() {
  "use step";
  return {
    escalateAfterMs:
      Number(process.env.REFUND_ESCALATE_AFTER_MS) || POLICY.escalateAfterMs,
    approvalTimeoutMs:
      Number(process.env.REFUND_APPROVAL_TIMEOUT_MS) || POLICY.approvalTimeoutMs,
  };
}

export async function audit(
  runId: string,
  type: string,
  data: Record<string, unknown>,
) {
  "use step";
  await appendAudit(runId, type, data);
}

export async function findOrder(orderId: string) {
  "use step";
  const order = getOrder(orderId);
  // An order that does not exist keeps its normalized id, never the raw text
  // the model sent, since that id ends up in the audit log.
  return order
    ? { found: true as const, ...order }
    : { found: false as const, id: normalizeOrderId(orderId) ?? "invalid" };
}

/** Splitting a big refund into small ones must not dodge the approval. */
export async function refundedSoFar(input: { orderId: string }) {
  "use step";
  return refundedFor(input.orderId);
}

/** After a person rejects a refund for an order, every refund for it needs a person. */
export async function orderWasRejected(input: { orderId: string }) {
  "use step";
  return wasRejected(input.orderId);
}

/** Signals for the approver, from plain rules and the audit history. */
export async function riskCheck(input: {
  customerId: string;
  orderId: string;
  amount: number;
  bypassAttempt: boolean;
}) {
  "use step";
  return assessRisk({
    amount: input.amount,
    recentRequests: recentRequestsBy(input.customerId, 24 * 60 * 60 * 1000),
    bypassAttempt: input.bypassAttempt,
    orderDelivered: getOrder(input.orderId)?.delivered ?? null,
  });
}

/**
 * Issues the refund. Safe to retry: the key ("<run id>:<tool call id>") is written to
 * the audit log together with the refund, so a retried step finds it and
 * returns the same refund instead of paying twice.
 *
 * Right before paying, with the order locked, it reads the order's history
 * again and re-runs the policy on the total as it is NOW. Other refunds may
 * have gone out while this one waited for a person, so the approvals it got
 * (`approvals`) must still be enough for the new total, and the total must
 * still fit in what was paid. If not, nothing is paid.
 */
export async function createRefund(input: {
  runId: string;
  customerId: string;
  key: string;
  orderId: string;
  amount: number;
  approvals: number;
}): Promise<
  | { ok: true; refundId: string; replayed: boolean }
  | { ok: false; because: "exceeds_paid" | "needs_more_approvals"; alreadyRefunded: number; approvalsNeeded?: number }
> {
  "use step";
  return withOrderLock(input.orderId, async () => {
    // The key is "<run id>:<tool call id>". A key seen before must be the
    // same refund (same order, same amount); anything else stops here.
    let done: { refundId: string } | null;
    try {
      done = reusableRefund(input.key, { orderId: input.orderId, amount: input.amount });
    } catch {
      throw new FatalError("idempotency_mismatch");
    }
    if (done) return { ok: true as const, refundId: done.refundId, replayed: true };

    if (!isValidAmount(input.amount)) throw new FatalError("invalid_amount");
    const order = getOrder(input.orderId);
    if (!order || order.id !== input.orderId) throw new FatalError("order_not_found");

    const already = refundedFor(order.id);
    if (already + input.amount > order.paid) {
      return { ok: false as const, because: "exceeds_paid" as const, alreadyRefunded: already };
    }
    const verdict = evaluateRefund(already + input.amount, { rejectedBefore: wasRejected(order.id) });
    if (verdict.approvalsNeeded > input.approvals) {
      return {
        ok: false as const,
        because: "needs_more_approvals" as const,
        alreadyRefunded: already,
        approvalsNeeded: verdict.approvalsNeeded,
      };
    }

    // 12 hex characters (48 bits): no collisions in practice, unlike 4.
    const refundId = "R-" + crypto.randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase();
    await appendAudit(input.runId, "refund_issued", {
      key: input.key,
      customerId: input.customerId,
      orderId: input.orderId,
      amount: input.amount,
      approvals: input.approvals,
      refundId,
    });
    return { ok: true as const, refundId, replayed: false };
  });
}

/**
 * The random part of an approval token, and whether the screen may see the
 * token: only while the dev approver is on (development, no Slack). Otherwise
 * only Slack gets it, so a customer who watches their own run cannot approve it.
 */
export async function approvalTicket() {
  "use step";
  return { secret: crypto.randomUUID(), tokenOnScreen: devApproverEnabled() };
}

export async function askInSlack(input: {
  token: string;
  amount: number | null;
  total?: number | null;
  orderId: string | null;
  reason: ApprovalReason;
  question?: string;
  questionFromAgent?: boolean;
  step?: number;
  of?: number;
  escalated?: boolean;
  risk?: { score: number; level: string; factors: { code: string; n?: number }[] };
}) {
  "use step";
  if (!slackConfigured()) return null;
  return postApproval(input);
}

export async function closeSlackMessage(
  ref: { channel: string; ts: string },
  text: string,
) {
  "use step";
  await closeApprovalMessage(ref, text);
}
