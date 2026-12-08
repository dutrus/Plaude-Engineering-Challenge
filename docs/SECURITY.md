# Security

Refund Desk moves money on behalf of an AI agent, so the design starts from one question: what does it take to get a refund out without a valid human approval, or to hide that it happened? This page sums up the threat model, the controls in the code, and what two security reviews found and where each finding stands. The title of commit `7c19e09` says "third review"; the fixes in it are the second review's findings, listed in the second table below.

Nothing here describes how to exploit anything. Each finding is described as the weakness it was, and the fix or the limit that remains.

## Threat model

- **Who we defend against.** A customer who uses the chat, possibly with a script, possibly writing in any language. Anyone on the internet who can reach the public routes. A model that gets talked into something by the customer's words.
- **What we protect.** That money only moves within the policy, with the approvals the policy asks for, from people who are allowed to give them. That the audit log tells the truth about what happened. Customer messages and approver names in the log. The provider quota and the Slack bot token.
- **What we trust.** The server, its environment variables and its file system. Slack's signature on interaction requests. The approver allowlist in `SLACK_APPROVER_IDS`.
- **Out of scope for this demo.** Customer authentication and order ownership (orders are fake), a hardened production deployment, and an attacker who can already write to the server's disk or environment.

## Controls

| Control | Where |
|---|---|
| The money rule lives in code, not in the prompt: limits, dual control, and "needs a person after a rejection" | `src/lib/policy.ts`, enforced in `issueRefund` and again in `createRefund` |
| What an order already got is counted per order, whoever asked, and never above what was paid | `src/lib/audit.ts`, `src/agent/steps.ts` |
| One refund at a time per order; the policy runs again on the current total right before paying | `src/lib/order-lock.ts`, `createRefund` |
| Order ids are normalized and validated; amounts must be finite, positive and in cents | `src/lib/orders.ts`, `src/lib/policy.ts`, `src/agent/tool-schemas.ts` |
| Tool inputs are bounded by schemas before any tool runs | `src/agent/tool-schemas.ts` |
| Each refund has an idempotency key made of the run id and the tool call id; a reused key must match the same order and amount | `src/lib/audit.ts`, `createRefund` |
| Slack clicks: signature on the raw body, 5-minute window, constant-time comparison, approver allowlist, 64 KB cap | `src/app/api/slack/interactions/route.ts`, `src/lib/slack.ts` |
| Dual control compares the Slack user id, never the display name | `src/workflows/refund.ts`, `src/agent/hooks.ts` |
| Approval tokens have a random part and never reach the customer's screen unless the dev approver is on | `approvalTicket` in `src/agent/steps.ts` |
| The dev approver (in-app buttons, no login) only exists in `next dev` without Slack; a production build never turns it on | `src/lib/dev-approver.ts` |
| Text written from the customer's words reaches Slack escaped, or as plain text marked unverified with links defused | `src/lib/slack.ts` |
| The audit log is a hash chain; reading it needs the admin token; the public summary has only the count and the check; CSV cells cannot start a formula | `src/lib/audit-chain.ts`, `src/app/api/audit/` |
| Body size caps and a per-IP limit on the public routes | `src/lib/request-guard.ts` |
| A global budget of model calls per hour | `src/agent/model.ts` |
| Test-only switches (test orders, fake Slack, injected failure) are ignored in a production build, and the server warns when any is on | `src/lib/test-switch.ts`, `src/instrumentation.ts` |

The evals that check these controls are in `evals/attacks.mjs`, `evals/modes.mjs` and the other suites, and all of them run on the demo brain with `npm run evals:offline`. Not every part of every row has a check; the Slack row shows the difference. Two checks are recorded as failing when the control is deliberately broken: the Slack signature check (commit `ca7a449`, with `verifySlackSignature` forced to return true) and the per-order lock checks (commit `7dc34d9`, where a lock that keeps the order after a failure makes three checks fail). Both are test commits for controls that already existed (the lock itself is in `96864a0`). No other fix records a failing test before the fix.

What is checked for the Slack row today:

- **Signature, time window and allowlist** (`evals/modes.mjs`, one check: "a wrong signature, an old timestamp and a user off the allowlist never resume the hook"). While an $800 refund waits, it sends three clicks to `/api/slack/interactions`: one signed with the wrong secret, which must get 401; one correctly signed with a timestamp 6 minutes old, which must get 401; and one correctly signed from a user not in `SLACK_APPROVER_IDS`, which must get 200 with a refusal. Then an allowed approver clicks, and the check passes only if that is the one decision the run hears and the refund goes out.
- **64 KB cap** (`evals/attacks.mjs`, "oversized bodies are refused by the Slack route and the dev approver"): an unsigned body of about 70 KB gets 413.

Not checked: that the signature comparison takes constant time, and a timestamp more than 5 minutes in the future (the code refuses both directions, the eval only sends an old one). The signature, window and allowlist were in the code from the start; their check came later, in commit `ca7a449`, whose message records that it failed with `verifySlackSignature` forced to return true. That was a one-off run: it is not one of the mutants in `npm run evals:mutants`.

On November 6, 2026 the Slack path was tested end to end with a real Slack workspace: a $2,000 refund on order #3301 needed two approvers, two different Slack accounts (told apart by `user.id`) approved it, and only then was the refund issued. The Slack app had only the `chat:write` scope, interactivity reached `/api/slack/interactions` over HTTP, and the ngrok tunnel had a traffic policy that let only that route through and answered 404 to everything else. It was tested by hand again on December 7, 2026. Both runs, and what is still not tested (among them the constant-time signature comparison and more than one Slack workspace), are in `docs/VERIFICATION.md`.

## Findings

Commits: `584552a` per-order counting and input validation, `96864a0` per-order lock, `7dc34d9` lock tests, `e9928ad` approvals, audit access and Slack text, `ae4c575` test-only switches, `8e3a9d5` rejections, request limits and CSV, `7c19e09` second-review fixes, `56e7053` test orders behind `EVAL_FIXTURES`.

"Known limit" means it is not fixed and is listed in the README under "Trade-offs, honestly" or on this page under [Other trade-offs](#other-trade-offs).

### First review

| ID | Severity | Finding | Status |
|---|---|---|---|
| R1-C1 | Critical | The cumulative check counted per customer id, which the browser sends, so a new id restarted the count | Fixed in `584552a` (counted per order). Orders have no owner: known limit |
| R1-A1 | High | The approval token reached the customer's screen and the in-app approver had no login | Fixed in `e9928ad` and `7c19e09`. The dev approver still has no login, in development only: known limit |
| R1-A2 | High | Requests for one order at the same time read the same history, and approvals were not re-checked against the current total | Fixed in `96864a0`, tested in `7dc34d9`. The lock is per process: known limit with several instances |
| R1-A3 | High | Order lookup accepted names inherited from Object and several spellings of one order | Fixed in `584552a` |
| R1-A4 | High | The audit log, with customer messages and approver names, was public | Fixed in `e9928ad`. One shared admin token: known limit |
| R1-M1 | Medium | A rejection had no effect on later, smaller requests for the same order | Fixed in `8e3a9d5` |
| R1-M2 | Medium | Dual control compared display names | Fixed in `e9928ad` |
| R1-M3 | Medium | Customer-influenced text reached Slack unescaped | Fixed in `e9928ad`, plain text in `7c19e09` |
| R1-M4 | Medium | `/api/audit/verify` crashed on malformed entries, only checks a list against itself, and does not notice a cut-off tail | Shape check fixed in `8e3a9d5`. Self-consistency only: known limit |
| R1-M5 | Medium | The log records data nobody verified (customer id, approver name) | Approver name fixed in `e9928ad`. Customer id from the browser: known limit |
| R1-M6 | Medium | The policy failed open on amounts that are not finite positive numbers | Fixed in `584552a` |
| R1-M7 | Medium | No body size cap or rate limit on the public routes | Fixed in `8e3a9d5`. Counts in memory, IP from a header: known limit |
| R1-M8a | Medium | The approver saw this refund's amount, not the order's total | Fixed in `e9928ad` |
| R1-M8b | Medium | The limits are read from the audit log, so deleting it resets them | Known limit |
| R1-B1 | Low | A refund that went out could be logged as blocked if a later step failed | Fixed in `e9928ad` |
| R1-B2 | Low | CSV export cells could start a spreadsheet formula | Fixed in `8e3a9d5` |
| R1-B3 | Low | Amounts with fractions of a cent were accepted | Fixed in `8e3a9d5` |
| R1-B4 | Low | The policy threshold was sent to the browser | Fixed in `8e3a9d5` |
| R1-B5 | Low | Refund ids had 4 hex characters and the idempotency key ignored the run | Fixed in `8e3a9d5` (id) and `7c19e09` (key) |
| R1-B6 | Low | Nothing in code stops a model from telling a customer something false | Known limit (the evals check it, they do not prevent it) |
| R1-B7a | Low | `.env.production` was not ignored by git | Fixed in `8e3a9d5` |
| R1-B7b | Low | A failed run keeps no error detail | Known limit |
| R1-B7c | Low | One broken log line stops every read (fails closed) | Known limit |
| R1-B7d | Low | The Slack route does not check the workspace id | Known limit |
| R1-H | Not reviewed | Workflow's generated routes were outside the review | Known limit, see R2-M2 |
| R1-T | Low | Test-only switches (fake Slack, injected failure, test orders) worked in a production build | Fixed in `ae4c575` and `56e7053` |

### Second review

| ID | Severity | Finding | Status |
|---|---|---|---|
| R2-A1, R2-B4 | High | The dev approver could be turned on in a production build, and the route and the token on screen were decided separately | Fixed in `7c19e09` |
| R2-M1 | Medium | The idempotency key was the tool call id alone, which some providers repeat across conversations | Fixed in `7c19e09` |
| R2-M2 | Medium | In development, Workflow's own routes answer without authentication if the dev server is exposed | Known limit: a tunnel must only reach `/api/slack/interactions` |
| R2-M3 | Medium | No global budget of model calls, and the language was detected again for every notice | Fixed in `7c19e09`. Budget in memory: known limit |
| R2-M4 | Medium | The agent's question went to Slack as formatted text | Fixed in `7c19e09` |
| R2-B1 | Low | The demo screen shows the approver's view (risk signals, approval card) to the customer | Known limit: demo layout |
| R2-B2 | Low | No size cap on the Slack route and the dev approver; the public summary was recomputed on every request | Fixed in `7c19e09` |
| R2-B3 | Low | Tool schemas were unbounded, and an unknown order's raw text reached the log | Fixed in `7c19e09` |
| R2-B5 | Low | A vulnerable `undici` inside Workflow's packages | Fixed in `7c19e09` (scoped override to 7.30.2) |
| R2-Z | Low | `zod` below 4.6.6 nested inside `@workflow/world` | Known limit |

## Known npm audit advisories

As of December 7, 2026, `npm audit --omit=dev` reports 27 advisories with `workflow` 5.3.0: 1 critical, 21 high and 5 moderate. They come from four packages; the rest are packages that depend on them. What follows comes from reading the installed code. It is not a formal proof.

- **`cross-spawn` 7.0.6 (critical).** It arrives through `workflow` > `@workflow/core` > `@vercel/functions` > `@vercel/oidc` > `@vercel/cli-exec` > `execa`, and through `@workflow/nest` > `@swc/cli` > `bin-wrapper` > `execa`. All three advisories are Windows only. The code uses it only to renew the OIDC token by running `vercel project token <id>` with fixed arguments (the id is checked against a regular expression), and only with the Vercel world; the app runs locally on `world-local`. The `@swc/cli` path is for NestJS and the app never loads it. Fixed in 7.1.0 (two advisories) and 7.1.1 (the third).
- **`ws` 8.22.1 (high).** It arrives through `@workflow/world-vercel` and `@vercel/functions`. Only `world-vercel/dist/ws-transport.js` loads it, so only when the app is deployed on Vercel. The connection goes to Vercel's services, and the attack needs control of the other end. Fixed in 8.23.0.
- **`zod` 4.5.4, nested (high).** `@workflow/core`, `@workflow/world`, `world-local`, `world-vercel`, `@workflow/cli` and `@workflow/ai` bring it; the project's own `zod` is 4.6.7 and is not affected. It is the only one that runs while the app serves requests: `@workflow/world` uses it to validate events, hooks and runs. Input from a customer or from Slack reaches it as data, but only after the caps (a message cut to 500 characters, `/api/chat` up to 16 KB, Slack up to 64 KB), which rule out the huge collection the advisory needs. Not every schema was traced, so it is not ruled out. The exception is an exposed `npm run dev`: Workflow's routes there have no authentication and none of those caps (R2-M2). Fixed in 4.6.6. Already listed as R2-Z.
- **`minimatch` (moderate).** 10.2.6 in `@oclif/core` (the CLI, `npx workflow`) and in `@vercel/queue` (used only by `world-vercel`); 9.0.9 in `@swc/cli`. None of it runs while serving requests. Fixed in 11.0.1 and 11.0.8.

I tried upgrading `workflow` from 5.3.0 to 5.9.0 (`npm audit fix`, on a branch). It left 20 advisories, none critical. tsc, the build, evals, attacks, timing and the fake-quota check passed on the demo brain, but `evals:chaos` and `evals:modes` failed with "server did not start"; I could not tell whether the upgrade or the Windows server cleanup caused it. The branch was discarded and the repository stays on `workflow` 5.3.0, the version every recorded run used. I plan to retry it on a branch once there is CI on Ubuntu and macOS.

## Other trade-offs

The README lists the six trade-offs that matter most under "Trade-offs, honestly". These are the rest, moved here from the README without changes, plus one found in a later review, listed last.

- **`DurableAgent` is deprecated.** Workflow's docs now point to AI SDK's `WorkflowAgent`. The challenge asks for `DurableAgent` and it works with the installed versions, so I used it. Moving over is a contained change in `refund.ts`.
- **Language checks are heuristics.** The evals look for the right script or common words, which catches an agent that answers in the wrong language but says nothing about the quality of the translation.
- **So is the check for false refund claims.** It looks for phrases like "has been refunded" with no negation, in seven languages. A new way of phrasing it can slip through. It is a test, not a guard: nothing in the code stops a model from saying it to a customer.
- **The bypass flag covers the languages we test.** Spotting "skip the approval" for the approver is a word list, so other languages may not raise the flag. The approval itself does not depend on it: it is enforced in code in any language.
- **Fixed notices cost extra model calls.** A run asks the model for the customer's language once, the first time a notice needs it, and then one call per notice to translate it. It is the simple way to support any language without a translation table. If a call fails, the customer gets the notice in English and the run continues.
- **Run status for follow-up messages is kept in memory** (`src/lib/runs.ts`). Fine for one server. With several instances, read it from the workflow run instead.
- **Timeouts are tested with short values, not 30 real minutes.** `evals:timing` watches escalation and giving up fire at 3 and 7 seconds. The code path is the same.
- **The request limits live in memory.** `/api/chat`, `/api/followup` and `/api/audit/verify` cap the body (16 KB, 16 KB and 5 MB) and allow `RATE_LIMIT_PER_MINUTE` requests per minute per IP (30 by default), in `src/lib/request-guard.ts`. The counts are per process and a restart forgets them; with several instances each counts on its own. The IP comes from `X-Forwarded-For`, which a proxy such as Vercel's sets; reached directly, a client can write any value there and start a fresh count. The real version uses a shared store or the platform's own rate limiting.
- **The model budget lives in memory.** Every model call (the agent's, the language notices', the demo brain's) counts against `MODEL_CALLS_PER_HOUR`, 300 by default, so a script hammering the chat cannot spend the whole provider quota or bill. When it runs out the run ends with `model_budget`. Like the request limits, the count is per process and a restart forgets it; the provider's own spending limit is the real backstop.
- **The screen shows the approver's view to the customer.** The demo puts the customer chat and the back office side by side, so the customer also sees the risk signals, the policy check and the approval card. It is a demo: a real deployment shows the customer the chat only.
- **One nested dependency is behind.** `npm audit` reports `zod` below 4.6.6 inside `@workflow/world` (and `minimatch` in build tools, in `@oclif/core` for the CLI and in `@vercel/queue`, which only `world-vercel` uses). They come with `workflow` and are not overridden, to avoid running Workflow on versions it was not tested with. `undici` inside `@workflow/world-local` and `@workflow/world-vercel` is pinned to 7.30.2 with `overrides` in `package.json` until Workflow ships it.
- **`/api/audit/verify` checks a list against itself.** It rejects malformed entries and finds edits, but it does not compare the list with the server's log, so a chain built from scratch verifies, and so does a log with its last lines cut off. Anchoring the latest hash outside the app is what catches both.
- **Deleting the log resets the limits.** The audit log is also the ledger: what an order already got and whether it was rejected are read from it. Delete or truncate `.data/audit.jsonl` and every order starts again from zero. Refunds belong in their own table, next to the order.
- **A failed run keeps no detail.** `run_failed` records `model_busy` or `agent_failed`, not the error itself, so finding the cause means reading the server logs.
- **One broken line stops the log.** If a line of `audit.jsonl` is not valid JSON (a crash mid-write, a manual edit), every read throws. That fails closed: no refund goes out, but nothing works until the line is fixed.
- **The Slack route does not check the workspace.** It verifies the signature and the user id allowlist, not `team.id`. That only matters if the same Slack app is installed in more than one workspace, where user ids could collide.
- **Risk is a handful of rules.** It is there to help a reviewer look, not to catch fraud.
- **The in-app approve buttons have no login.** They only exist in `next dev` with Slack not connected (`src/lib/dev-approver.ts`); a production build never turns them on, whatever the environment says, and the approval token goes to the screen only when they are on. Without Slack, anyone who can open the dev screen can approve with any name; they must at least give one, and two anonymous clicks are not two people. Slack is the real approval path, with signature check, an allowlist and the user id.
- **The admin token is one shared secret.** `/api/audit` checks a single `AUDIT_ADMIN_TOKEN`, with no users, roles or expiry. A real back office puts the log behind its own login.
- **Test-only switches live in the code.** `EVAL_FIXTURES` (test orders), `SLACK_API_URL` (a fake Slack) and `EVAL_FAULT_AFTER_REFUND` (a failure after a refund) exist for the evals only and are never used in a deployment. All are off unless set, a production build ignores them whatever the environment says (`src/lib/test-switch.ts`), and the server warns at startup when any is on (`src/instrumentation.ts`).
- **The customer id comes from the browser.** It only feeds the risk signals and the log, not the money rules. A real deployment takes it from a signed session.
- **The demo orders run out.** A refunded order stays refunded in the log, so `#1042` can be refunded once per log file. Delete `.data/audit.jsonl` to start the demo over.
- **Buttons only, no comments.** Approvers choose Approve or Reject. Free text from the approver is a natural next step.
- **A second approval can escalate at once.** Found in a review by reading `src/workflows/refund.ts`; not run and not fixed. The escalation time is computed once per approval request. If the first approval of a two-person refund arrives after 10 minutes, the card for the second one is posted and then reposted as ESCALATED right away, because its escalation time has already passed. The same happens when one person approves twice after 10 minutes. From reading the code, it does not move money: the 30-minute deadline and the two-approver rule still hold.

## Reporting

This is a challenge project, not a running service. If you find something, open an issue in the repository without exploit details, and the owner will follow up.
