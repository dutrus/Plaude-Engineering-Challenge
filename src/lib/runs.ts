/**
 * Tracks what each run is doing so a customer can keep writing while the
 * agent works or waits for a person.
 *
 * In the real version the workflow itself holds this state and customer
 * messages arrive through a hook. The contract with the screen is the same.
 */

export type RunStatus = "working" | "waiting" | "done";

const g = globalThis as unknown as { __refundRuns?: Map<string, RunStatus> };
const runs: Map<string, RunStatus> = (g.__refundRuns ??= new Map<
  string,
  RunStatus
>());

export function setRunStatus(runId: string, status: RunStatus) {
  runs.set(runId, status);
  // Keep the map small: finished runs are not needed for long.
  if (status === "done") setTimeout(() => runs.delete(runId), 60_000);
}

export function getRunStatus(runId: string): RunStatus | null {
  return runs.get(runId) ?? null;
}
