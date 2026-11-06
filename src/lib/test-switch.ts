/**
 * Switches that exist only for the evals (test orders, a fake Slack, an
 * injected failure).
 * A production build ignores them, whatever the environment says: pointing
 * SLACK_API_URL elsewhere would send the Slack bot token to that host.
 */
export const TEST_SWITCHES = ["EVAL_FIXTURES", "SLACK_API_URL", "EVAL_FAULT_AFTER_REFUND"] as const;

export function testSwitch(name: (typeof TEST_SWITCHES)[number]): string | undefined {
  if (process.env.NODE_ENV === "production") return undefined;
  return process.env[name] || undefined;
}
