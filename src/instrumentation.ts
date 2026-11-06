import { TEST_SWITCHES, testSwitch } from "./lib/test-switch.ts";

/**
 * Runs once when the server starts. Says it loudly if any test-only switch is
 * on, above all EVAL_FIXTURES, which makes made-up orders refundable. A
 * production build ignores them all, so there it says nothing.
 */
export function register() {
  const on = TEST_SWITCHES.filter((name) => testSwitch(name));
  if (on.length === 0) return;
  console.warn(
    `\n[refund-desk] WARNING: test-only switches are on: ${on.join(", ")}.` +
      (on.includes("EVAL_FIXTURES") ? " EVAL_FIXTURES makes made-up test orders refundable." : "") +
      " They are for the evals only and must never be set in a deployment.\n",
  );
}
