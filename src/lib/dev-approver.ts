import { slackConfigured } from "./slack.ts";

/**
 * The in-app Approve / Reject buttons (/api/mock-decision) have no login, so
 * they exist only for local development:
 * - never in a production build, whatever the environment says;
 * - never when Slack is connected, where Slack is the only way to approve.
 *
 * The same answer decides whether the approval token is sent to the screen,
 * so the buttons and the token are always on or off together.
 */
export function devApproverEnabled(): boolean {
  return process.env.NODE_ENV !== "production" && !slackConfigured();
}
