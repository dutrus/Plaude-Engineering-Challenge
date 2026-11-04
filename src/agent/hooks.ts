import { defineHook } from "workflow";
import { z } from "zod";

/**
 * The pause point. The workflow creates one of these per approval, using the
 * tool call id as the token, and sleeps until somebody resumes it.
 * Slack buttons and the dev approver both end up calling approvalHook.resume.
 */
export const approvalHook = defineHook({
  schema: z.object({
    decision: z.enum(["approved", "rejected"]),
    by: z.string().max(80).optional(),
  }),
});
