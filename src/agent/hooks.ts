import { defineHook } from "workflow";
import { z } from "zod";

/**
 * The pause point. The workflow creates one of these per approval, with a
 * token that has a random part, and sleeps until somebody resumes it.
 * Slack buttons and the dev approver both end up calling approvalHook.resume.
 *
 * approverId is who decided (the Slack user id), and it is what dual control
 * compares. `by` is only the name shown to people: anyone can change a name.
 */
export const approvalHook = defineHook({
  schema: z.object({
    decision: z.enum(["approved", "rejected"]),
    approverId: z.string().min(1).max(120),
    by: z.string().max(80).optional(),
  }),
});
