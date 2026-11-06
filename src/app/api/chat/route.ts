import { start } from "workflow/api";
import type { AgentEvent } from "@/lib/events";
import { rateLimited, readJsonCapped } from "@/lib/request-guard";
import { setRunStatus } from "@/lib/runs";
import { refundWorkflow } from "@/workflows/refund";

export const dynamic = "force-dynamic";

/**
 * Starts a durable run and relays its events to the screen as
 * newline-delimited JSON. The run itself does not depend on this connection:
 * if the tab closes, the workflow keeps going (and keeps waiting for Slack).
 */
export async function POST(req: Request) {
  const limited = rateLimited(req, "chat");
  if (limited) return limited;
  const read = await readJsonCapped(req, 16 * 1024);
  if (!read.ok) return read.response;
  const body = read.body as {
    message?: unknown;
    customerId?: unknown;
  } | null;

  const message =
    typeof body?.message === "string" ? body.message.trim().slice(0, 500) : "";
  if (!message) {
    return Response.json({ error: "message_required" }, { status: 400 });
  }

  // Who is asking. The screen sends one id per browser session; the risk
  // signals use it to notice repeated requests.
  const customerId =
    typeof body?.customerId === "string" && body.customerId
      ? body.customerId.slice(0, 64)
      : "anonymous";

  const run = await start(refundWorkflow, [message, customerId]);
  const runId = run.runId;
  setRunStatus(runId, "working");

  const encoder = new TextEncoder();
  const line = (event: AgentEvent) => encoder.encode(JSON.stringify(event) + "\n");
  let cancelled = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(line({ type: "run_started", runId }));
      const reader = run.getReadable<AgentEvent>({ namespace: "events" }).getReader();
      try {
        while (!cancelled) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value.type === "approval_requested") setRunStatus(runId, "waiting");
          else if (value.type === "approval_resolved") setRunStatus(runId, "working");
          else if (value.type === "done" || value.type === "error") setRunStatus(runId, "done");
          controller.enqueue(line(value));
        }
      } catch {
        if (!cancelled) controller.enqueue(line({ type: "error", message: "stream_failed" }));
      } finally {
        setRunStatus(runId, "done");
        reader.releaseLock();
        if (!cancelled) controller.close();
      }
    },
    cancel() {
      // The viewer left. The run does not: it is durable.
      cancelled = true;
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
