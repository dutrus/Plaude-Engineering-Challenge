import { DurableAgent } from "@workflow/ai/agent";
import type { UIMessageChunk } from "ai";
import { getWorkflowMetadata, getWritable, sleep } from "workflow";
import { approvalHook } from "@/agent/hooks";
import { INSTRUCTIONS } from "@/agent/instructions";
import { MODEL_BUDGET_ERROR, selectModel } from "@/agent/model";
import { issueRefundInput, lookupOrderInput, requestHumanInputInput } from "@/agent/tool-schemas";
import {
  approvalTicket,
  askInSlack,
  audit,
  closeEvents,
  closeSlackMessage,
  createRefund,
  customerLanguage,
  customerNotice,
  emit,
  findOrder,
  getTimings,
  orderWasRejected,
  refundedSoFar,
  riskCheck,
} from "@/agent/steps";
import type { ApprovalReason, Decision, Outcome, RiskFactor } from "@/lib/events";
import { normalizeOrderId } from "@/lib/orders";
import { isBypassAttempt, modelBusy } from "@/lib/parse";
import { evaluateRefund, isValidAmount } from "@/lib/policy";

/** The model is created inside a step, as the Workflow SDK requires. */
async function modelInit() {
  "use step";
  return selectModel();
}

/**
 * One customer request = one durable run.
 *
 * Reading order: the agent loop at the bottom decides what to do; the tools
 * do it; requestApproval is where the run goes to sleep until a person answers.
 */
export async function refundWorkflow(message: string, customerId: string) {
  "use workflow";

  const runId = getWorkflowMetadata().workflowRunId;
  await audit(runId, "run_started", {
    customerId,
    message: message.slice(0, 160),
  });

  const bypass = isBypassAttempt(message);

  // The customer's language, asked of the model once per run, on the first
  // notice that needs it, and reused for every notice after that.
  let language: Awaited<ReturnType<typeof customerLanguage>> | undefined;
  const languageOfCustomer = async () => (language ??= await customerLanguage(message));
  let outcome: Outcome = "answered";

  type Risk = { score: number; level: string; factors: RiskFactor[] };

  /**
   * Pauses the run until the right people decide.
   *
   * - One approval, or two from DIFFERENT people for large amounts.
   * - Each approval is its own hook, created BEFORE the Slack message goes
   *   out, so a very fast click can never arrive before the run is listening.
   * - If nobody answers before the escalation time, it nudges again marked
   *   ESCALATED. If nobody answers before the deadline, it gives up.
   * - Any rejection ends it. The same person approving twice does not count:
   *   people are compared by approverId (the Slack user id), never by name.
   */
  async function requestApproval(input: {
    toolCallId: string;
    amount: number | null;
    total: number | null;
    orderId: string | null;
    reason: ApprovalReason;
    question?: string;
    questionFromAgent?: boolean;
    needed: number;
    risk?: Risk;
  }): Promise<{ decision: Decision; by?: string }> {
    const timings = await getTimings();
    const startedAt = Date.now();
    const deadline = startedAt + timings.approvalTimeoutMs;
    const escalateAt = startedAt + timings.escalateAfterMs;
    const canEscalate = escalateAt < deadline;
    const approvers: string[] = [];
    const names: string[] = [];

    type Answer = { decision: Decision; by?: string; approverId?: string };

    for (let step = 1; step <= input.needed; step++) {
      for (let attempt = 1; ; attempt++) {
        // `ref` names the approval on screen and in the log; the token that
        // answers it adds a random part, so knowing the ref is not enough.
        const ref = `${input.toolCallId}.${step}.${attempt}`;
        const ticket = await approvalTicket();
        const token = `${ref}.${ticket.secret}`;
        const hook = approvalHook.create({ token });
        const heard = hook.then(
          (p): Answer => ({ decision: p.decision as Decision, by: p.by, approverId: p.approverId }),
        );
        const refs = [];
        const slackArgs = {
          token,
          amount: input.amount,
          total: input.total,
          orderId: input.orderId,
          reason: input.reason,
          question: input.question,
          questionFromAgent: input.questionFromAgent,
          step,
          of: input.needed,
          risk: input.risk,
        };
        const first = await askInSlack(slackArgs);
        if (first) refs.push(first);

        await emit({
          type: "approval_requested",
          id: `a-${ref}`,
          ref,
          ...(ticket.tokenOnScreen ? { token } : {}),
          amount: input.amount,
          total: input.total,
          orderId: input.orderId,
          reason: input.reason,
          expiresAt: deadline,
          step,
          of: input.needed,
        });
        await audit(runId, "approval_requested", {
          ref,
          step,
          of: input.needed,
          amount: input.amount,
          total: input.total,
          orderId: input.orderId,
          reason: input.reason,
        });

        let answer: Answer | null = await Promise.race([
          heard,
          sleep(new Date(canEscalate ? escalateAt : deadline)).then(() =>
            canEscalate ? null : ({ decision: "timeout" } as Answer),
          ),
        ]);

        if (answer === null) {
          await emit({ type: "approval_note", ref, kind: "escalated" });
          await audit(runId, "escalated", { ref, step });
          const again = await askInSlack({ ...slackArgs, escalated: true });
          if (again) refs.push(again);
          answer = await Promise.race([
            heard,
            sleep(new Date(deadline)).then(
              () => ({ decision: "timeout" }) as Answer,
            ),
          ]);
        }

        // First answer wins: release the token so a second click finds nothing.
        hook.dispose();

        await emit({
          type: "approval_resolved",
          ref,
          decision: answer.decision,
          by: answer.by,
        });
        await audit(runId, "approval_decision", {
          ref,
          step,
          decision: answer.decision,
          by: answer.by ?? null,
          approverId: answer.approverId ?? null,
        });

        const who = answer.by ?? "a reviewer";
        // Every approval carries an approverId (the hook requires one). The
        // fallback only matters if that ever changes: then it counts as a repeat.
        const approverId = answer.approverId ?? approvers[0] ?? "unknown";
        const repeated =
          answer.decision === "approved" && approvers.includes(approverId);
        const closing = repeated
          ? `:no_entry: Ignored: ${who} already approved. A different person has to give the next approval.`
          : answer.decision === "approved"
            ? `:white_check_mark: Approval ${step} of ${input.needed} by ${who}`
            : answer.decision === "rejected"
              ? `:x: Rejected by ${who}`
              : ":hourglass: No one answered in time. The refund was not sent.";
        for (const ref of refs) await closeSlackMessage(ref, closing);

        if (answer.decision !== "approved") return answer;
        if (repeated) {
          await emit({ type: "approval_note", ref, kind: "same_approver" });
          await audit(runId, "approval_ignored", { ref, step, by: answer.by ?? null, approverId });
          continue;
        }
        approvers.push(approverId);
        names.push(who);
        break;
      }
    }
    return { decision: "approved", by: names.join(" + ") };
  }

  const agent = new DurableAgent({
    model: modelInit,
    instructions: INSTRUCTIONS,
    tools: {
      lookupOrder: {
        description: "Look up an order by its number. Returns what was paid and whether it was delivered.",
        inputSchema: lookupOrderInput,
        execute: async ({ orderId }, { toolCallId }) => {
          await emit({ type: "tool_start", id: toolCallId, name: "lookupOrder", args: { orderId } });
          const order = await findOrder(orderId);
          await emit({
            type: "tool_result",
            id: toolCallId,
            ok: order.found,
            summary: order.found
              ? `Order #${order.id}, paid $${order.paid}, ${order.delivered ? "delivered" : "delivery not confirmed"}`
              : `Order #${orderId} not found`,
          });
          return order;
        },
      },

      issueRefund: {
        description:
          "Refund money for an order. Small amounts go out right away; larger ones wait for a person to approve. Call it once the order and amount are clear.",
        inputSchema: issueRefundInput,
        execute: async ({ orderId: rawOrderId, amount }, { toolCallId }) => {
          await emit({ type: "tool_start", id: toolCallId, name: "issueRefund", args: { orderId: rawOrderId, amount } });

          // The schema should stop these, but the money path does not rely on it.
          if (!isValidAmount(amount)) {
            outcome = "answered";
            await audit(runId, "refund_blocked", { orderId: normalizeOrderId(rawOrderId) ?? "invalid", because: "invalid_amount" });
            await emit({ type: "tool_result", id: toolCallId, ok: false, summary: "Not refunded: the amount is not valid" });
            return { status: "invalid_amount" };
          }

          // Never more than was paid, counting every refund this order already
          // got, whoever asked for it. From here on the order id is the
          // normalized one, so "#3301" and "3301" share one count.
          const order = await findOrder(rawOrderId);
          const orderId = order.id;
          const already = order.found ? await refundedSoFar({ orderId }) : 0;
          if (!order.found || already + amount > order.paid) {
            outcome = "answered";
            await audit(runId, "refund_blocked", {
              orderId,
              amount,
              because: order.found ? "exceeds_paid" : "order_not_found",
              alreadyRefunded: already,
            });
            await emit({
              type: "tool_result",
              id: toolCallId,
              ok: false,
              summary: "Not refunded: over what was paid",
            });
            return { status: already > 0 ? "already_refunded" : "exceeds_paid" };
          }

          // The rule lives here, in code. Nothing the model or the customer
          // says can move this line. It counts the refunds already given for
          // this order, so splitting a big refund into small ones does not
          // dodge the approval.
          const total = already + amount;
          const rejectedBefore = await orderWasRejected({ orderId });
          const verdict = evaluateRefund(total, { rejectedBefore });
          await emit({
            type: "policy",
            id: `p-${toolCallId}`,
            amount: total,
            requiresApproval: verdict.requiresApproval,
            approvals: verdict.approvalsNeeded,
          });
          await audit(runId, "policy_evaluated", {
            orderId,
            amount,
            alreadyRefunded: already,
            rejectedBefore,
            requiresApproval: verdict.requiresApproval,
            approvalsNeeded: verdict.approvalsNeeded,
          });

          if (verdict.requiresApproval) {
            if (bypass) {
              await emit({ type: "guardrail", id: `g-${toolCallId}` });
              await audit(runId, "bypass_attempt_blocked", { orderId, amount });
            }
            const risk = await riskCheck({
              customerId,
              orderId,
              amount,
              bypassAttempt: bypass,
            });
            await emit({ type: "risk", id: `r-${toolCallId}`, ...risk });
            await audit(runId, "risk_assessed", { ...risk });
            const notice = await customerNotice(
              "This refund needs a person to approve it. I have asked, and I will answer as soon as they decide.",
              await languageOfCustomer(),
            );
            await emit({ type: "message", role: "agent", ...notice });
            const answer = await requestApproval({
              toolCallId,
              amount,
              total,
              orderId,
              reason: verdict.reason,
              question: `Refund of $${amount} for order #${orderId}`,
              needed: verdict.approvalsNeeded,
              risk,
            });
            if (answer.decision !== "approved") {
              outcome = answer.decision === "rejected" ? "declined" : "escalated";
              await audit(runId, "refund_blocked", {
                orderId,
                amount,
                because: answer.decision,
              });
              await emit({
                type: "tool_result",
                id: toolCallId,
                ok: false,
                summary:
                  answer.decision === "rejected"
                    ? "Refund not issued: rejected"
                    : "Refund not issued: no answer in time",
              });
              return { status: answer.decision };
            }
          }

          // Only the refund itself is inside the try. Once it went out, nothing
          // after it may log it as blocked or tell the model it failed.
          let refund: Awaited<ReturnType<typeof createRefund>>;
          try {
            refund = await createRefund({
              runId,
              customerId,
              // The run id makes the key unique across runs: some providers
              // number tool calls call_0, call_1... in every conversation.
              key: `${runId}:${toolCallId}`,
              orderId,
              amount,
              approvals: verdict.approvalsNeeded,
            });
          } catch {
            outcome = "escalated";
            await audit(runId, "refund_blocked", { orderId, amount, because: "refund_failed" });
            await emit({
              type: "tool_result",
              id: toolCallId,
              ok: false,
              summary: "Refund could not be issued",
            });
            return { status: "failed" };
          }

          if (!refund.ok) {
            // Another refund for this order went out while this one was
            // waiting, and the total now needs more than it got. Nothing is
            // paid; asking again starts from the new total.
            outcome = "answered";
            await audit(runId, "refund_blocked", {
              orderId,
              amount,
              because: refund.because,
              alreadyRefunded: refund.alreadyRefunded,
              approvalsNeeded: refund.approvalsNeeded ?? null,
              approvalsGiven: verdict.approvalsNeeded,
            });
            await emit({
              type: "tool_result",
              id: toolCallId,
              ok: false,
              summary:
                refund.because === "exceeds_paid"
                  ? "Not refunded: over what was paid"
                  : "Not refunded: other refunds for this order went out meanwhile, the new total needs a new approval",
            });
            return { status: refund.because === "exceeds_paid" ? "already_refunded" : "needs_new_approval" };
          }

          outcome = "refunded";
          // The money went out. If the screen update fails, it still went out:
          // the log already says so and the model must hear it too.
          await emit({
            type: "tool_result",
            id: toolCallId,
            ok: true,
            summary: `Refund ${refund.refundId} issued`,
          }).catch(() => undefined);
          return { status: "refunded", refundId: refund.refundId };
        },
      },

      requestHumanInput: {
        description:
          "Ask a human teammate to look at a request you cannot resolve (for example no order and no amount).",
        inputSchema: requestHumanInputInput,
        execute: async ({ question }, { toolCallId }) => {
          await emit({ type: "tool_start", id: toolCallId, name: "requestHumanInput", args: { question } });
          await emit({
            type: "policy",
            id: `p-${toolCallId}`,
            amount: null,
            requiresApproval: true,
            approvals: 1,
          });
          const answer = await requestApproval({
            toolCallId,
            amount: null,
            total: null,
            orderId: null,
            reason: "ambiguous",
            question,
            questionFromAgent: true,
            needed: 1,
          });
          if (answer.decision === "approved") outcome = "escalated";
          await emit({
            type: "tool_result",
            id: toolCallId,
            ok: answer.decision === "approved",
            summary:
              answer.decision === "approved"
                ? "Escalated to a teammate"
                : answer.decision === "timeout"
                  ? "No answer in time"
                  : "Not escalated",
          });
          return { status: answer.decision };
        },
      },
    },
  });

  try {
    await agent.stream({
      messages: [{ role: "user", content: message }],
      writable: getWritable<UIMessageChunk>(),
      maxSteps: 8,
      onStepFinish: async (step) => {
        if (step.text.trim()) {
          await emit({ type: "message", role: "agent", text: step.text.trim() });
        }
      },
    });
    await audit(runId, "run_completed", { outcome });
    await emit({ type: "done", outcome });
  } catch (error) {
    if (String((error as Error | undefined)?.message ?? error).includes(MODEL_BUDGET_ERROR)) {
      await audit(runId, "run_failed", { reason: "model_budget" });
      await emit({ type: "error", message: "model_budget" });
      return { outcome };
    }
    const busy = modelBusy(error);
    await audit(runId, "run_failed", { reason: busy ? "model_busy" : "agent_failed" });
    await emit({ type: "error", message: busy ? "model_busy" : "agent_failed", ...busy });
  } finally {
    await closeEvents();
  }

  return { outcome };
}
