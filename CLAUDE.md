# Refund Desk

A Next.js app with a durable agent (Workflow DevKit `DurableAgent`) that handles refund requests and pauses for a human in Slack when a decision is too big for it. Built for Plaude's engineering challenge: a Next.js UI, an agent on `DurableAgent` with a Slack human-in-the-loop step, and plain-text instructions covering refunds, high-value operations and ambiguous requests.

The whole project is in English (UI, Slack, README, comments, docs). The agent answers each customer in the language they write in.

See [README.md](README.md) for the full picture, [docs/DESIGN.md](docs/DESIGN.md) for the reasoning behind each decision, and [docs/SECURITY.md](docs/SECURITY.md) for the threat model and review findings.

## Commands

- `npm install`, then `npm run dev` (http://localhost:3000). With no keys it runs on the demo brain.
- `npx workflow web` to inspect runs (steps, sleeping hooks).
- `npx tsc --noEmit` and `npx next build` before committing.
- `npm run evals:offline` runs every suite except mutants on the demo brain, starts its own servers and spends no model quota. Run it to get the current pass counts; do not copy counts into docs by hand.
- To run a suite by hand, start the app with `EVAL_FIXTURES=1 npm run dev` and run `npm run evals`, `evals:attacks` or `evals:timing`. `evals:timing` needs short timings: `REFUND_ESCALATE_AFTER_MS=3000 REFUND_APPROVAL_TIMEOUT_MS=7000`. `evals:chaos` and `evals:modes` start and stop their own servers.
- `npm run evals:mutants` breaks the rules on purpose and checks the evals notice. It spends no quota but needs a clean git tree, and takes about 10 minutes.
- `bash evals/tools/verify-live.sh --use-quota` runs the false-claim checks against a real model (about 175 model calls). Only run it when asked.
- Do not use `pkill -f next`; stop dev servers by PID.

## Structure

| Piece | Where |
|---|---|
| Workflow and the three tools | `src/workflows/refund.ts` |
| Plain-text instructions | `src/agent/instructions.ts` |
| Hook (the pause point) | `src/agent/hooks.ts` |
| Steps that touch the outside (Slack, refund, events) | `src/agent/steps.ts` |
| Tool input schemas | `src/agent/tool-schemas.ts` |
| Model selection and budget | `src/agent/model.ts` |
| Demo brain (scripted, English only) | `src/agent/demo-model.ts` |
| Fixed customer-facing notices, localized | `src/agent/localize.ts` |
| Refund policy | `src/lib/policy.ts` |
| Slack signature, allowlist, messages | `src/lib/slack.ts`, `src/app/api/slack/interactions/route.ts` |
| Audit log (hash chain, store, routes) | `src/lib/audit-chain.ts`, `src/lib/audit.ts`, `src/app/api/audit/` |
| Risk signals for approvers | `src/lib/risk.ts` |
| Event contract between server and UI | `src/lib/events.ts` |
| UI | `src/app/page.tsx`, `src/components/`, `src/app/globals.css`, `src/lib/copy.ts` |
| Test-only switches | `src/lib/test-switch.ts`, `src/instrumentation.ts` |
| Evals | `evals/` (`lib.mjs` has the shared helpers and pacing) |

## Money rules live in code

- The money rule lives in `src/lib/policy.ts` and is enforced in `issueRefund` and again in `createRefund` right before paying. Never rely on the prompt alone for anything that protects money.
- Tiers: up to $50 auto-approved, up to $1,000 one approver, above $1,000 two different approvers (compared by Slack user id). After a rejection every refund for that order needs a person. Escalation re-posts in the same Slack channel marked ESCALATED after 10 minutes, and the run gives up at 30. All of these values are in `src/lib/policy.ts`.
- Refunds are counted per order (cumulative), so splitting a refund does not dodge the limit.
- Plain-text behavior (tone, ambiguity, when to ask) lives in `src/agent/instructions.ts`.

## Conventions

- The UI only knows the event contract in `src/lib/events.ts`.
- Customers get their own language; everything the team reads stays in English (tool arguments, tool results, Slack, audit log). Text our code sends to a customer goes through `src/agent/localize.ts`.
- The demo brain only speaks English. Do not add translation tables to it. Language checks only run with a real model.
- `DurableAgent` is deprecated in the Workflow docs (`WorkflowAgent` replaces it), but the challenge asks for it. Keep it; the README says so.
- Verify Workflow API names in `node_modules/workflow/docs` before changing them.
- `@openrouter/ai-sdk-provider` stays on 2.x and `@ai-sdk/google` on 3.x while `ai` is on 6.
- `EVAL_FIXTURES` (test orders), `SLACK_API_URL` (fake Slack) and `EVAL_FAULT_AFTER_REFUND` are for the evals only. Never set them in a deployment; a production build ignores them.
- The dev approver (in-app buttons) only exists in `next dev` without Slack. In a production build approvals come only as signed Slack clicks.
- `.env`, `.env*.local`, `.data` and `.workflow-data` are gitignored. Never commit secrets.
- With a real model the evals pace themselves (`evals/lib.mjs`) and exit 2 when the provider quota runs out; that is not a failed check. When a check fails, find out whether the model or the instructions are at fault before changing anything.

## Testing status

The Slack path was tested end to end with a real Slack workspace; see [Testing it](README.md#testing-it) in the README for what was run and what is still not tested. Other known gaps (a crash in the middle of a step is not covered locally, the audit log is a file, the per-order lock and limits live in one process) are listed under "Trade-offs, honestly" in the README and "Other trade-offs" in [docs/SECURITY.md](docs/SECURITY.md). What was run and when is in [docs/VERIFICATION.md](docs/VERIFICATION.md).
