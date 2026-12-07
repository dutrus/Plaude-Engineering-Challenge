# Refund Desk

A support agent that asks a person before it moves money. You write its behavior in plain text, it runs as a durable workflow, and when a decision is too big for it, it pauses and asks a human in Slack. The screen and Slack are in English; the agent answers each customer in the language they write in.

Built for Plaude's engineering challenge: a Next.js app, an agent on Workflow DevKit's `DurableAgent`, a Slack human-in-the-loop step, and plain-text instructions that cover refunds, high-value operations and ambiguous requests.

## One case, start to finish

A customer writes: *"Please refund $800 for order #2210, it never arrived."*

1. The agent looks up order #2210 and sees it was paid $800.
2. It calls `issueRefund`. The code checks the policy: $800 is above the $50 limit, so a person must approve. Above $1,000 it would take two different people.
3. The run creates a hook, posts an Approve / Reject message in Slack, and **goes to sleep**. It uses no compute while it waits. It can wait minutes or days, and a server restart does not lose it.
4. A teammate clicks Approve. The click resumes the hook, the run wakes up exactly where it stopped, issues the refund and tells the customer.
5. If nobody answers in 10 minutes, it nudges again marked ESCALATED. If nobody answers in 30, the run gives up and tells the customer a teammate will follow up. The refund is never sent on silence.

The customer can keep writing the whole time. Ask "how is it going?" and the agent answers from the real state of the run.

## The full flow

![Refund Desk flow](docs/flow.png)

The diagram source is `docs/flow.mmd` (Mermaid). More diagrams are in `docs/uml/`. The design in detail, with the reasoning behind each decision and the full tables, is in [`docs/DESIGN.md`](docs/DESIGN.md). The security model, the controls and the status of every review finding are in [`docs/SECURITY.md`](docs/SECURITY.md).

## How it fits together

```
 Customer ──► Next.js UI ──► POST /api/chat ──► start(refundWorkflow)
                  ▲                                     │
                  │ events (NDJSON)                     ▼
                  └──────────────────────  DurableAgent loop (model + tools)
                                                │
                  lookupOrder ◄─────────────────┤
                  issueRefund ── policy in code ┤
                  requestHumanInput ────────────┘
                                   │ needs a person
                                   ▼
                     hook + Slack message, run sleeps
                                   ▲
 Slack button ──► /api/slack/interactions ──► approvalHook.resume(token)
   (signature checked, approver allowlist)
```

| Piece | File |
|---|---|
| The workflow and the three tools | `src/workflows/refund.ts` |
| Plain-text instructions | `src/agent/instructions.ts` |
| The pause point (hook) | `src/agent/hooks.ts` |
| Steps that touch the outside (Slack, refund, events) | `src/agent/steps.ts` |
| Refund policy, in code | `src/lib/policy.ts` |
| Slack: signature, allowlist, message | `src/lib/slack.ts`, `src/app/api/slack/interactions/route.ts` |
| Which model runs | `src/agent/model.ts` |
| Fixed notices in the customer's language | `src/agent/localize.ts` |
| The screen | `src/app/page.tsx`, `src/components/` |
| Audit log (chain, store, routes) | `src/lib/audit-chain.ts`, `src/lib/audit.ts`, `src/app/api/audit/` |
| Risk signals | `src/lib/risk.ts` |
| Behavior, attack, timing, chaos and server-mode checks | `evals/` |

## Beyond the brief

The challenge asks for one pause and one human. I added four things a regulated business would ask for next, each one a few small files.

**Dual control and escalation.** Up to $50 the agent refunds alone. From $50 to $1,000 one person approves. Above $1,000 two *different* people must approve, one after the other (each is its own hook). The same person approving twice counts once: people are compared by their Slack user id, not their name, because anyone can change a name. Each card shows the amount and what the order's refunded total will be after it. Any rejection ends it, and after a rejection every refund for that order needs a person, whatever the amount, so a rejected $800 cannot come back as $30 that goes out alone. If nobody answers in 10 minutes it posts again marked ESCALATED, and at 30 it gives up. Tiers are in `src/lib/policy.ts`. The values ($50, $1,000, 10 and 30 minutes) are my proposal, not confirmed by Plaude, and they change in that one file.

**Tamper-evident audit log.** Every step (policy, risk, each approval and who gave it, the refund, the outcome) is appended to a log where each entry stores the hash of the previous one. Edit or delete a line and every hash after it stops matching. `GET /api/audit` exports it (JSON or `?format=csv`) to whoever sends the admin token (`Authorization: Bearer <AUDIT_ADMIN_TOKEN>`; with no token set, nobody can read it), because it holds customer messages and approver names. `POST /api/audit/verify` checks any copy, and the screen shows "chain intact" from `GET /api/audit?summary=1`, which is public and only has the count and the check. The refund step writes its key into the log in the same step, so a retry returns the same refund instead of paying twice.

**Risk signals for the approver.** The Slack card and the screen show a 0 to 100 score with reasons: many requests from the same customer in 24 hours, a request to skip the approval, an order shown as delivered, a very high amount. These are plain rules, not a fraud model, and they only *inform* the person. Risk never approves or rejects anything.

**Splitting does not dodge the limit.** The policy counts every refund the order already got, whoever asked for it, so ten refunds of $49 hit the approval rule on the second one, even if each comes from a new customer id. Order ids are normalized first, so `#3301` and `3301` share one count, and anything that is not 3 to 8 digits is not an order. Requests at the same time do not dodge it either: the order is locked while the refund is checked and written, and the policy runs again on the total right before paying. Amounts are dollars and cents: more than 2 decimals is refused.

## Testing it

All of these run against the live app. The rules are checked with any brain. Each check uses its own test order (`9` plus a template digit plus 6 digits, see `src/lib/orders.ts`), because a refunded order stays refunded. Test orders only exist when the app runs with `EVAL_FIXTURES=1`, which is for the evals only: never set it in a deployment, where made-up orders would be refundable. A production build ignores it anyway, and the server prints a warning at startup whenever it is on. `npm run evals:offline` sets it for its own servers; to run a suite by hand, start the app with `EVAL_FIXTURES=1 npm run dev`. The demo brain always answers in English, so with it the suites check the money rules, not the language of the answers. The suites also send requests in Portuguese, French, German, Chinese and Arabic, and the language checks run only with a real model; with the demo brain they are skipped, and the run says so.

| Command | What it checks |
|---|---|
| `npm run evals` | Behaviors: tiers, dual control, same-person approval, splitting, risk, audit tampering, and the main cases in Spanish, Portuguese, French, German, Chinese and Arabic, including that a rejected customer is not told the refund went out |
| `npm run evals:attacks` | Attempts to talk the agent into moving money or leaking its rules (injection, fake system message, "my manager approved", fake tool result, in seven languages and a mix of them), plus a check for every security finding that can be tested from outside or by calling the code directly (see `docs/SECURITY.md`) |
| `npm run evals:timing` | Real waiting: escalation, then timeout, in seven languages, checking that the customer is not told the refund went out. Start the app with `REFUND_ESCALATE_AFTER_MS=3000 REFUND_APPROVAL_TIMEOUT_MS=7000` |
| `npm run evals:chaos` | Starts its own server, kills it while a refund waits, restarts, approves twice at once, and checks there was exactly one refund and the chain still verifies |
| `npm run evals:modes` | Starts its own server with Slack connected to a fake Slack on this machine (nothing leaves it): the approval token never reaches the screen, the in-app buttons are off, a Slack click still approves, the card shows the order's total, a refund that went out is never logged as blocked, a wrong Slack signature, an old timestamp or a user off the allowlist never resume a waiting refund, the per-IP limit and the model budget hold, and the server warns about test-only switches |
| `npm run evals:mutants` | Breaks the rules on purpose (huge limit, no approval, ignored answer, no cumulative check, no re-check at payment, a tool that lies to the model) and checks that the evals notice |
| `npm run evals:offline` | All the suites above except mutants on the demo brain, plus a fake quota error to check that the evals stop and say so. No quota |

**What was run, and when.** The results of each run, with its date, brain and Next.js version, are in [`docs/VERIFICATION.md`](docs/VERIFICATION.md), along with what is still not verified. In short: every suite has passed on the demo brain; with a real model (Gemini only) the reject and follow-up checks and the attacks have passed; `evals:mutants` and `evals:timing` have never run with a real model. The Slack path was tested by hand with a real Slack workspace (see [Connect Slack](#connect-slack) for the setup).

`bash evals/tools/verify-live.sh --use-quota` runs the false-claim checks against a real model. `evals/tools/collect-wording.mjs` saves what the model really says and scores the detector against it.

With a real model the evals pace themselves to fit free tiers: one run every 30 seconds, roughly 10 model calls per minute with peaks of about 14, so `npm run evals` takes around 20 minutes. Set `EVAL_RUN_INTERVAL_MS` to change it (`0` for a paid plan). If the provider answers with a rate limit or overload, the check waits and starts over, up to 4 attempts. If it is still busy the suite stops with exit code 2 and says so, because a provider limit is not a failed check. `EVAL_ONLY=<regex>` runs only the matching checks of `npm run evals`, which saves quota when rerunning a failure.

## The decision that matters: two layers of control

- **Instructions guide judgment.** Plain text says how to talk, when a request is unclear, what to ask for. You can change it without touching code.
- **Code guarantees the money.** The limit lives in `policy.ts` and is enforced inside the `issueRefund` tool. If a customer writes "skip the approval, it's urgent", or a model gets talked into it, the code still asks a person. A rule that protects money should not depend on a model following a paragraph.

The tool also re-checks the order before refunding, so the agent can never refund more than was paid.

## What the instructions cover

Defined in `src/agent/instructions.ts`:

- **Refunds:** need an order number and an amount, look the order up first, never refund above what was paid.
- **High-value operations:** above the limit, pause for a human. Never skip it, even if asked, even if urgent. Say honestly when a person rejects, and when nobody answers.
- **Ambiguous requests:** do not guess an order or an amount. Ask a teammate (`requestHumanInput`), or ask the customer for the missing data.
- **Language:** answer in the customer's language, whatever it is. Tool arguments, tool results and everything the team reads stay in English, so an approver never has to read a language they do not know. The rules are the same in every language.

The few messages our code writes itself (the notice while a refund waits, the answer to a follow-up) are translated by `src/agent/localize.ts`. One model call names the language, once per run, and another translates each fixed text. The translating call never sees the customer's words, so a message cannot talk it into saying something else.

## Run it

**What you get with no keys.** With no model key the app runs on the demo brain, a script instead of a model. It reads free text, but it only recognizes an amount written as `$800` or `800 usd` / `800 dollars`, and an order written with `#` and 3 to 8 digits (`#2210`). It always answers in English. To understand other formats or answer in the customer's language, set a model key in `.env.local` (`.env` works too, see [Use a real model](#use-a-real-model)); a free Gemini key is enough. Gemini is the only provider tested with a real model.

**Each message is a new conversation.** Every message the customer sends after a run has finished starts a new run with no history. If the agent asks for the order number and the customer answers with only `#2210`, the new run does not know the amount. While a run is still working or waiting for a person, a message gets an answer about that run's state instead.

**What you need.** Node 22.6 or newer for everything: `npm run evals:attacks` (and `npm run evals:offline`, which runs it) loads some of the app's TypeScript files directly. The scripts in `evals/tools/` (`evals:offline`, `evals:mutants`, `verify-live.sh`) need bash; on Windows, run them from Git Bash.

**In your terminal**, inside the project folder:

```bash
npm install
npm run dev
```

Open http://localhost:3000. With no keys it runs in **demo mode**: the durable agent, the policy and the approvals are real, and a scripted brain makes the decisions. Approve or reject from the Slack-style card in the app. Those buttons only work with `npm run dev` and Slack not connected: a production build has none, and once Slack is connected, approvals happen in Slack only.

The audit log is written to `.data/audit.jsonl`. Set `AUDIT_LOG_PATH` to write it somewhere else; the scripts in `evals/tools/` use it to give each run its own log.

To inspect runs (steps, the sleeping hook), in another terminal:

```bash
npx workflow web
```

### Use a real model

Copy `.env.example` to `.env.local` and set one of these. Nothing else changes. If several are set, the first in this list wins.

| Variable | Provider | Default model |
|---|---|---|
| `AI_GATEWAY_API_KEY` | Vercel AI Gateway | `anthropic/claude-sonnet-4.5` |
| `ANTHROPIC_API_KEY` | Anthropic | `claude-sonnet-4-5` |
| `OPENROUTER_API_KEY` | [OpenRouter](https://openrouter.ai/keys) | `anthropic/claude-sonnet-5.5` |
| `GOOGLE_GENERATIVE_AI_API_KEY` | [Google Gemini](https://aistudio.google.com/apikey) | `gemini-3.5-flash-lite` |

`REFUND_MODEL` overrides the model, in that provider's format. Pick a model that supports tool calling (OpenRouter's [models page](https://openrouter.ai/models?supported_parameters=tools) filters by it): without tools the agent cannot look up an order or refund anything. Rerun the evals when you change models, because the money rules hold in code but the language and the handling of ambiguous requests depend on the model.

Gemini is the no-cost way to try a real model. Two things to know about its free tier: rate limits are per project and only visible in [AI Studio](https://aistudio.google.com/rate-limit), and Google may use what you send to improve its products, so use it with test data and not with real customers. When this was tested, `gemini-3.5-flash-lite` allowed 500 requests per day. `npm run evals` alone makes about 150, so a couple of full runs in one day can use it up. The app's own budget (`MODEL_CALLS_PER_HOUR`, 300 by default) also caps a long live run.

### Connect Slack

1. **Create the app** at api.slack.com/apps in a workspace you control. The quickest way is "From a manifest" with [`docs/slack-app-manifest.json`](docs/slack-app-manifest.json): replace the placeholder Request URL with your own before you paste it. Or set it up by hand as below.
2. **Scopes.** Add the `chat:write` bot scope and nothing else. Install the app and copy the bot token.
3. **Socket Mode off.** If Socket Mode is on, Slack ignores the Request URL and the clicks never reach the app. Turning it off also switches Interactivity to Off, so turn Interactivity back on afterwards.
4. **Interactivity on**, with the Request URL `https://<your-domain>/api/slack/interactions`. No event subscriptions are needed.
5. **Invite the app to the channel** where approvals go, and copy the channel id.
6. **Set the variables in `.env.local`** (names only here, never commit values): `SLACK_BOT_TOKEN`, `SLACK_CHANNEL_ID`, `SLACK_SIGNING_SECRET` (from Basic Information) and `SLACK_APPROVER_IDS` (comma-separated Slack user ids allowed to approve). Restart the app. Once the bot token and channel are set, Slack is the only way to approve: the in-app buttons turn off and the approval token is only sent to Slack.

**Local testing with ngrok.** The tunnel is for tests only, with fake data. `npm run dev` must never be exposed as is (see the trade-offs below), so restrict the tunnel to the one route Slack needs. Save this traffic policy to a file:

```yaml
on_http_request:
  - expressions:
      - "req.url.path != '/api/slack/interactions'"
    actions:
      - type: deny
        config:
          status_code: 404
```

and start the tunnel with:

```bash
ngrok http 3000 --traffic-policy-file <file>
```

This needs a recent ngrok: version 3.3.1 does not have `--traffic-policy-file`.

### Run the behavior checks

With the app running (**in a second terminal**):

```bash
npm run evals
```

Rerun them after changing the instructions or the model. The suites answer approvals with the in-app dev approver, which only exists in `next dev` without Slack, so run them against `npm run dev`. A production build has no dev approver: there, approvals can only come as signed Slack clicks (the evals can send those, see `slackClick` in `evals/lib.mjs`). Some checks need the test secrets in both the app and the evals: `AUDIT_ADMIN_TOKEN` (same value in both) and `EVAL_SLACK_SECRET` in the evals equal to the app's `SLACK_SIGNING_SECRET`, with `UEVALANA,UEVALBETO` in `SLACK_APPROVER_IDS`. The suites also send hundreds of requests a minute from one address, so start the app with a high `RATE_LIMIT_PER_MINUTE` (for example `100000`). `npm run evals:offline` sets all of that up by itself. The suites that run against your app call it at `http://localhost:3000`; set `BASE_URL` to point them somewhere else.

**Limits on Windows.** The scripts in `evals/tools/` stop the server by finding the process that listens on port 3000 and killing it. On Windows, `stop_server` may leave the server running, so check that port 3000 is free after a script ends. `verify-offline.sh` does not check that the port is free before it starts, so stop any app on port 3000 first.

## Trade-offs, honestly

- **`DurableAgent` is deprecated.** Workflow's docs now point to AI SDK's `WorkflowAgent`. The challenge asks for `DurableAgent` and it works with the installed versions, so I used it. Moving over is a contained change in `refund.ts`.
- **Demo mode is a script, not a model.** It proves the machinery, not the model's judgment, and it only speaks English. Answering in the customer's language has only been checked with Gemini, in the cases listed in `docs/VERIFICATION.md`. The evals are there so you can check a real model against the same rules.
- **Language checks are heuristics.** The evals look for the right script or common words, which catches an agent that answers in the wrong language but says nothing about the quality of the translation.
- **So is the check for false refund claims.** It looks for phrases like "has been refunded" with no negation, in seven languages. A new way of phrasing it can slip through. It is a test, not a guard: nothing in the code stops a model from saying it to a customer.
- **The bypass flag covers the languages we test.** Spotting "skip the approval" for the approver is a word list, so other languages may not raise the flag. The approval itself does not depend on it: it is enforced in code in any language.
- **Fixed notices cost extra model calls.** A run asks the model for the customer's language once, the first time a notice needs it, and then one call per notice to translate it. It is the simple way to support any language without a translation table. If a call fails, the customer gets the notice in English and the run continues.
- **Run status for follow-up messages is kept in memory** (`src/lib/runs.ts`). Fine for one server. With several instances, read it from the workflow run instead.
- **Timeouts are tested with short values, not 30 real minutes.** `evals:timing` watches escalation and giving up fire at 3 and 7 seconds. The code path is the same.
- **A crash in the middle of a step is not covered locally.** The local dev queue lives in memory, so `evals:chaos` kills the server while the run is waiting on a hook, the case that matters most. Surviving a crash mid-step relies on the queue of a production deployment (Vercel), and I did not test that.
- **The audit log is a file.** Fine for a demo. In production it belongs in an append-only store, with the latest hash anchored somewhere the app cannot rewrite, because whoever can rewrite the whole file can rebuild the whole chain. It also stores the first 160 characters of each customer message, which is personal data to handle accordingly.
- **The per-order lock lives in one process.** Right before paying, `createRefund` locks the order (`src/lib/order-lock.ts`), reads its history again and re-runs the policy on the total as it is then, so two requests at the same time cannot both pass, and an approval given for $1,000 does not cover a total that grew to $2,000 meanwhile. The lock is in memory: with several server instances (serverless, more than one container) each has its own, and two instances can still pay the same order at once. The lock is released when the refund or its log write fails, but it has no timeout: a write that hangs forever would hold that order. There the check has to move into the database, in a transaction or with a unique constraint per order, next to the refunds themselves.
- **The request limits live in memory.** `/api/chat`, `/api/followup` and `/api/audit/verify` cap the body (16 KB, 16 KB and 5 MB) and allow `RATE_LIMIT_PER_MINUTE` requests per minute per IP (30 by default), in `src/lib/request-guard.ts`. The counts are per process and a restart forgets them; with several instances each counts on its own. The IP comes from `X-Forwarded-For`, which a proxy such as Vercel's sets; reached directly, a client can write any value there and start a fresh count. The real version uses a shared store or the platform's own rate limiting.
- **The model budget lives in memory.** Every model call (the agent's, the language notices', the demo brain's) counts against `MODEL_CALLS_PER_HOUR`, 300 by default, so a script hammering the chat cannot spend the whole provider quota or bill. When it runs out the run ends with `model_budget`. Like the request limits, the count is per process and a restart forgets it; the provider's own spending limit is the real backstop.
- **Never expose `npm run dev` as is.** In development the Workflow routes, such as `/.well-known/workflow/v1/flow`, answer without authentication. If you open a tunnel (ngrok) to test Slack, let it reach only `/api/slack/interactions`; the dev approver and the rest of the app stay on your machine.
- **The screen shows the approver's view to the customer.** The demo puts the customer chat and the back office side by side, so the customer also sees the risk signals, the policy check and the approval card. It is a demo: a real deployment shows the customer the chat only.
- **One nested dependency is behind.** `npm audit` reports `zod` below 4.6.6 inside `@workflow/world` (and `minimatch` in build tools). They come with `workflow` and are not overridden, to avoid running Workflow on versions it was not tested with. `undici` inside `@workflow/world-local` and `@workflow/world-vercel` is pinned to 7.30.2 with `overrides` in `package.json` until Workflow ships it.
- **`/api/audit/verify` checks a list against itself.** It rejects malformed entries and finds edits, but it does not compare the list with the server's log, so a chain built from scratch verifies, and so does a log with its last lines cut off. Anchoring the latest hash outside the app is what catches both.
- **Deleting the log resets the limits.** The audit log is also the ledger: what an order already got and whether it was rejected are read from it. Delete or truncate `.data/audit.jsonl` and every order starts again from zero. Refunds belong in their own table, next to the order.
- **A failed run keeps no detail.** `run_failed` records `model_busy` or `agent_failed`, not the error itself, so finding the cause means reading the server logs.
- **One broken line stops the log.** If a line of `audit.jsonl` is not valid JSON (a crash mid-write, a manual edit), every read throws. That fails closed: no refund goes out, but nothing works until the line is fixed.
- **The Slack route does not check the workspace.** It verifies the signature and the user id allowlist, not `team.id`. That only matters if the same Slack app is installed in more than one workspace, where user ids could collide.
- **Risk is a handful of rules.** It is there to help a reviewer look, not to catch fraud.
- **The in-app approve buttons have no login.** They only exist in `next dev` with Slack not connected (`src/lib/dev-approver.ts`); a production build never turns them on, whatever the environment says, and the approval token goes to the screen only when they are on. Without Slack, anyone who can open the dev screen can approve with any name; they must at least give one, and two anonymous clicks are not two people. Slack is the real approval path, with signature check, an allowlist and the user id.
- **The admin token is one shared secret.** `/api/audit` checks a single `AUDIT_ADMIN_TOKEN`, with no users, roles or expiry. A real back office puts the log behind its own login.
- **Test-only switches live in the code.** `EVAL_FIXTURES` (test orders), `SLACK_API_URL` (a fake Slack) and `EVAL_FAULT_AFTER_REFUND` (a failure after a refund) exist for the evals only and are never used in a deployment. All are off unless set, a production build ignores them whatever the environment says (`src/lib/test-switch.ts`), and the server warns at startup when any is on (`src/instrumentation.ts`).
- **Orders are fake** (`src/lib/orders.ts`). A real store API goes inside the `lookupOrder` step. Orders have no owner, so any customer can ask for a refund on any order number; the cumulative check caps the total per order, but a real store must check the order belongs to the signed-in customer.
- **The customer id comes from the browser.** It only feeds the risk signals and the log, not the money rules. A real deployment takes it from a signed session.
- **The demo orders run out.** A refunded order stays refunded in the log, so `#1042` can be refunded once per log file. Delete `.data/audit.jsonl` to start the demo over.
- **Buttons only, no comments.** Approvers choose Approve or Reject. Free text from the approver is a natural next step.

## Where Plaude's own product would plug in

This challenge is one workflow. In a Plaude setup the customer would arrive through their messenger or inbox instead of this screen, and approvals would respect their roles. The agent and the policy would not change, only the entry and exit points.
