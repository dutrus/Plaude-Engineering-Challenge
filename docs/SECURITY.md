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

The evals that check these controls are in `evals/attacks.mjs`, `evals/modes.mjs` and the other suites, and all of them run on the demo brain with `npm run evals:offline`. Not every part of every row has a check; the Slack row shows the difference. The checks for the fixes were written to fail before the fix and pass after it.

What is checked for the Slack row today:

- **Signature, time window and allowlist** (`evals/modes.mjs`, one check: "a wrong signature, an old timestamp and a user off the allowlist never resume the hook"). While an $800 refund waits, it sends three clicks to `/api/slack/interactions`: one signed with the wrong secret, which must get 401; one correctly signed with a timestamp 6 minutes old, which must get 401; and one correctly signed from a user not in `SLACK_APPROVER_IDS`, which must get 200 with a refusal. Then an allowed approver clicks, and the check passes only if that is the one decision the run hears and the refund goes out.
- **64 KB cap** (`evals/attacks.mjs`, "oversized bodies are refused by the Slack route and the dev approver"): an unsigned body of about 70 KB gets 413.

Not checked: that the signature comparison takes constant time, and a timestamp more than 5 minutes in the future (the code refuses both directions, the eval only sends an old one). The signature, window and allowlist were in the code from the start; their check came later, in commit `ca7a449`, whose message records that it failed with `verifySlackSignature` forced to return true. That was a one-off run: it is not one of the mutants in `npm run evals:mutants`.

On November 6, 2026 the Slack path was tested end to end with a real Slack workspace: a $2,000 refund on order #3301 needed two approvers, two different Slack accounts (told apart by `user.id`) approved it, and only then was the refund issued. The Slack app had only the `chat:write` scope, interactivity reached `/api/slack/interactions` over HTTP, and the ngrok tunnel had a traffic policy that let only that route through and answered 404 to everything else. It was tested by hand again on December 7, 2026. Both runs, and what is still not tested (among them the constant-time signature comparison and more than one Slack workspace), are in `docs/VERIFICATION.md`.

## Findings

Commits: `584552a` per-order counting and input validation, `96864a0` per-order lock, `7dc34d9` lock tests, `e9928ad` approvals, audit access and Slack text, `ae4c575` test-only switches, `8e3a9d5` rejections, request limits and CSV, `7c19e09` second-review fixes, `56e7053` test orders behind `EVAL_FIXTURES`.

"Known limit" means it is not fixed and is listed in the README under "Trade-offs, honestly".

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

## Reporting

This is a challenge project, not a running service. If you find something, open an issue in the repository without exploit details, and the owner will follow up.
