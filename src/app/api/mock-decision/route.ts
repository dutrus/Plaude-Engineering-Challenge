import { HookNotFoundError } from "workflow/errors";
import { approvalHook } from "@/agent/hooks";
import { devApproverEnabled } from "@/lib/dev-approver";
import { readJsonCapped } from "@/lib/request-guard";

export const dynamic = "force-dynamic";

/**
 * Dev approver: the Approve / Reject buttons in the app's simulated Slack
 * card. It resumes the same hook the real Slack route resumes.
 *
 * It has no login: whoever knows a token could approve. So it only works in
 * local development without Slack (devApproverEnabled): never in a production
 * build, and never once Slack is connected. The same switch decides whether
 * the token is sent to the screen at all.
 */
export async function POST(req: Request) {
  if (!devApproverEnabled()) {
    return Response.json({ ok: false, error: "disabled" }, { status: 403 });
  }

  const read = await readJsonCapped(req, 2 * 1024);
  if (!read.ok) return read.response;
  const body = read.body as {
    token?: unknown;
    decision?: unknown;
    by?: unknown;
  } | null;

  const token = typeof body?.token === "string" ? body.token : "";
  const decision = body?.decision;
  if (!token || (decision !== "approved" && decision !== "rejected")) {
    return Response.json({ ok: false, error: "bad_request" }, { status: 400 });
  }
  // Two clicks with no name must not count as two people.
  const by = typeof body?.by === "string" ? body.by.trim().slice(0, 40) : "";
  if (!by) {
    return Response.json({ ok: false, error: "name_required" }, { status: 400 });
  }

  try {
    await approvalHook.resume(token, { decision, approverId: `dev:${by}`, by });
    return Response.json({ ok: true });
  } catch (error) {
    if (HookNotFoundError.is(error)) {
      return Response.json(
        { ok: false, error: "unknown_or_already_answered" },
        { status: 409 },
      );
    }
    throw error;
  }
}
