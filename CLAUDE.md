# Refund Desk (Plaude engineering challenge)

Next.js app with a durable agent (Workflow DevKit `DurableAgent`) that handles refund requests and pauses for a human in Slack when needed. Owner: Victoria. Reply to her in Spanish, no em-dashes, and say explicitly when a step is run in the terminal.

## Challenge (from https://plaude.com/api/challenge)
1. Next.js UI. 2. Agent with `DurableAgent` and a Slack human-in-the-loop step. 3. Base plain-text instructions (refunds, high-value ops, ambiguous requests). 4. Email opentowork@plaude.com with the GitHub repo link (Victoria sends it herself). Use next, workflow, github, readme.

Founder's later requirement: the whole project is in English (UI, Slack, README, comments, docs), and the agent must handle any language with customers.

## State
Done and tested: workflow, tools, policy in code, hook pause, Slack route (signature, allowlist, tested with simulated signed payloads), demo brain, UI (chat never locks).
Extras, all tested: dual control (two different approvers above $1000) and escalation (10 min, give up at 30), hash-chained audit log with export and verify, risk signals for approvers, cumulative per-order check so splitting does not dodge the limit. Checks: `npm run evals` (37, one of them model-only), `evals:attacks` (41), `evals:timing` (needs short timing env vars), `evals:chaos` (starts and kills its own server). `evals:offline` and `evals:mutants` spend no quota; mutants needs a clean tree.

Missing:
- Slack not tested with a real workspace (Victoria must create one, free). Needs bot token, channel id, signing secret, her Slack user id in SLACK_APPROVER_IDS, and a public URL (ngrok) for Interactivity.
- Real model: Gemini `gemini-3.5-flash-lite` (free tier). The false-refund-claim detector in evals/lib.mjs (`refundClaim`) was widened after a mutant showed it missed real wording. Pending when quota allows, and only when Victoria asks: `bash evals/tools/verify-live.sh --use-quota` (about 175 model calls, never run from the repo yet). OpenRouter wiring is tested against a local fake only, never with a working key. Language checks only run with a real model.
- Free tier limits are only visible in AI Studio. The evals pace themselves (lib.mjs) and exit 2 when quota runs out. If a check fails, tell Victoria whether the model or the instructions are at fault before changing anything.
- Crash in the middle of a step is not covered locally (local queue is in memory). Needs a production deployment to test.
- Audit log is a file (.data/audit.jsonl). Move to an append-only store if this ever leaves demo.
- UI is a generic placeholder design. Restyle to match plaude.com (look at the site with screenshots first). Only globals.css and copy.ts should need to change.
- Create the GitHub repo and push (github.com/dutrus). The folder has no repo of its own: run `git init` inside it first, because the enclosing repo is the home directory. .env and .workflow-data are gitignored.
- Confirm thresholds with Victoria: $50 auto-approve and $1000 dual-control limits, 10 min escalation and 30 min timeout are placeholders (src/lib/policy.ts). Escalation re-posts in the same Slack channel marked ESCALATED.

## Rules of the design
- Money rule lives in code (src/lib/policy.ts, enforced in issueRefund), never only in the prompt.
- Plain-text behavior lives in src/agent/instructions.ts.
- The UI only knows the event contract in src/lib/events.ts.
- Customers get their own language; everything the team reads stays in English (tool arguments, tool results, Slack, audit log). Text our code sends to a customer goes through src/agent/localize.ts.
- The demo brain only speaks English. Do not add translation tables to it.
- `DurableAgent` is deprecated in Workflow docs (WorkflowAgent replaces it) but the challenge asks for it. Keep it, mention in README.
- Verify Workflow API names in node_modules/workflow/docs before changing them.
- `@openrouter/ai-sdk-provider` stays on 2.x and `@ai-sdk/google` on 3.x while `ai` is on 6.

## Commands (terminal)
- `npm install`, `npm run dev` (http://localhost:3000), `npx workflow web` to inspect runs.
- `npm run evals` with `EVAL_FIXTURES=1 npm run dev` running (test orders, evals only, never in a deployment; the dev approver only exists in next dev without Slack; a production build has none, so approvals there come only as signed Slack clicks). `npm run evals:offline` sets up everything itself.
- `npx tsc --noEmit` and `npx next build` before committing.
- Do not use `pkill -f next`; kill by PID.
- Short timings for tests: `REFUND_ESCALATE_AFTER_MS=3000 REFUND_APPROVAL_TIMEOUT_MS=7000 npm run dev`.
