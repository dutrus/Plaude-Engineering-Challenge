import { localize } from "@/agent/localize";
import { getRunStatus } from "@/lib/runs";

export const dynamic = "force-dynamic";

/**
 * A customer writes while a run is still working or waiting for a person.
 * The reply comes from the run's real state, so it is always accurate.
 * If the run already finished, the screen starts a new run instead.
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as {
    runId?: unknown;
    message?: unknown;
  } | null;

  const runId = typeof body?.runId === "string" ? body.runId : "";
  const message =
    typeof body?.message === "string" ? body.message.trim().slice(0, 500) : "";
  if (!runId || !message) {
    return Response.json({ error: "bad_request" }, { status: 400 });
  }

  const status = getRunStatus(runId);
  if (status !== "working" && status !== "waiting") {
    return Response.json({ active: false });
  }

  const { text: reply, fallback } = await localize(
    status === "waiting"
      ? "Your refund is still waiting for a person to approve it. I will tell you as soon as they decide."
      : "I am still working on your case, one moment.",
    message,
  );

  return Response.json({ active: true, status, reply, fallback });
}
