import { modelMode } from "@/agent/model";
import { slackConfigured } from "@/lib/slack";

export const dynamic = "force-dynamic";

/** What the app is running with. No secrets, only which parts are on. */
export function GET() {
  return Response.json({ brain: modelMode(), slack: slackConfigured() });
}
