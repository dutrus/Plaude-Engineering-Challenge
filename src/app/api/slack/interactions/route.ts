import { HookNotFoundError } from "workflow/errors";
import { approvalHook } from "@/agent/hooks";
import { readTextCapped } from "@/lib/request-guard";
import { isAuthorizedApprover, verifySlackSignature } from "@/lib/slack";

export const dynamic = "force-dynamic";

/**
 * Slack calls this when someone clicks Approve or Reject.
 *
 * Order matters:
 *  1. Verify Slack's signature on the RAW body. Anyone can POST here.
 *  2. Check the person is allowed to approve. A signed request only proves
 *     it came from Slack, not that this user may decide.
 *  3. Resume the hook. The first answer wins; the run ignores later ones.
 *  4. Answer fast: Slack gives 3 seconds.
 */
export async function POST(req: Request) {
  // A button click is a few KB. Anything far bigger is not Slack.
  const read = await readTextCapped(req, 64 * 1024);
  if (!read.ok) return read.response;
  const raw = read.text;

  const valid = verifySlackSignature(
    raw,
    req.headers.get("x-slack-request-timestamp"),
    req.headers.get("x-slack-signature"),
    process.env.SLACK_SIGNING_SECRET,
  );
  if (!valid) return new Response("invalid signature", { status: 401 });

  const payloadText = new URLSearchParams(raw).get("payload");
  if (!payloadText) return new Response("bad request", { status: 400 });

  let payload: {
    user?: { id?: string; name?: string };
    actions?: { action_id?: string; value?: string }[];
  };
  try {
    payload = JSON.parse(payloadText);
  } catch {
    return new Response("bad request", { status: 400 });
  }

  const action = payload.actions?.[0];
  const userId = payload.user?.id ?? "";
  const token = action?.value ?? "";
  if (!token || (action?.action_id !== "approve" && action?.action_id !== "reject")) {
    return new Response("bad request", { status: 400 });
  }

  const reply = (text: string, replace = false) =>
    Response.json({
      response_type: "ephemeral",
      replace_original: replace,
      text,
    });

  if (!isAuthorizedApprover(userId)) {
    return reply(":no_entry: You are not on the list of people who can approve refunds.");
  }

  const approved = action.action_id === "approve";
  try {
    // Dual control compares the user id: a name can be changed, the id cannot.
    await approvalHook.resume(token, {
      decision: approved ? "approved" : "rejected",
      approverId: `slack:${userId}`,
      by: (payload.user?.name ?? userId).slice(0, 80),
    });
  } catch (error) {
    if (HookNotFoundError.is(error)) {
      return reply(":information_source: This request was already answered or has expired.");
    }
    throw error;
  }

  // Empty 200 acknowledges the click. The run rewrites the Slack message with
  // the decision that actually counted, so a double click cannot mislead.
  return new Response(null, { status: 200 });
}
