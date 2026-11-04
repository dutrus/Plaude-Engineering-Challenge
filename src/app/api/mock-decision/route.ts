import { HookNotFoundError } from "workflow/errors";
import { approvalHook } from "@/agent/hooks";

export const dynamic = "force-dynamic";

/**
 * Dev approver: the Approve / Reject buttons in the app's simulated Slack
 * card. It resumes the same hook the real Slack route resumes.
 *
 * Off in production unless ALLOW_DEV_APPROVER=1, because it has no login:
 * whoever knows a token could approve.
 */
export async function POST(req: Request) {
  if (
    process.env.NODE_ENV === "production" &&
    process.env.ALLOW_DEV_APPROVER !== "1"
  ) {
    return Response.json({ ok: false, error: "disabled" }, { status: 403 });
  }

  const body = (await req.json().catch(() => null)) as {
    token?: unknown;
    decision?: unknown;
    by?: unknown;
  } | null;

  const token = typeof body?.token === "string" ? body.token : "";
  const decision = body?.decision;
  if (!token || (decision !== "approved" && decision !== "rejected")) {
    return Response.json({ ok: false, error: "bad_request" }, { status: 400 });
  }
  const by = typeof body?.by === "string" ? body.by.slice(0, 40) : undefined;

  try {
    await approvalHook.resume(token, { decision, by });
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
