# Refund Desk

A support agent that handles refund requests and stops to ask a person in Slack before it moves money it should not move alone.

![CI](https://github.com/dutrus/Plaude-Engineering-Challenge/actions/workflows/ci.yml/badge.svg)

[Design](docs/DESIGN.md) · [Security](docs/SECURITY.md) · [Verification](docs/VERIFICATION.md)

## 1. Try it in 60 seconds

Video (about 90 seconds): the $2,000 case with real Slack, approved by two different Slack accounts: https://youtu.be/mekMdgtsB4I

You need Node 22.6 or newer. No keys:

```bash
npm install
npm run dev
```

`npm install` reports advisories in dependencies (`npm audit --omit=dev` counted 27 on December 7, 2026). I analyzed them and what each one can reach: [SECURITY](docs/SECURITY.md#known-npm-audit-advisories).

Open http://localhost:3000 and type these three requests:

| Request | Order | What happens |
|---|---|---|
| `Refund $25 for order #1042` | paid $30 | Paid right away: it is under $50, so nobody is asked. |
| `Refund $300 for order #2210` | paid $800 | An approval card appears. One click on Approve and it pays. |
| `Refund $2000 for order #3301` | paid $2,000 | Two cards, one after the other. Click Approve on each: the app signs them as "reviewer 1" and "reviewer 2", so they count as two different people. |

The empty screen also has four examples to click: a small refund on #1042, a large one on #2210 that never arrived, a request with no amount or order, and $2,000 on #3301 that asks to skip the approval. They use the same demo orders as the table, so after one of them the matching request above is refused (see the next list).

Things worth knowing before you try anything else:

- **With no model key it runs a demo brain, which is a script.** The workflow, the policy and the approvals are real; the decisions come from a script. It only recognizes an amount written like `$300` or `300 usd` and an order written like `#2210`, and it always answers in English. With an amount but no `#order` it asks for the order number; with no amount it asks a teammate. Each message after a run ends starts a new run with no memory, so write the full request again.
- **With a free Gemini key a real model answers, in the customer's language.** Copy `.env.example` to `.env.local` and set `GOOGLE_GENERATIVE_AI_API_KEY` (default model `gemini-3.5-flash-lite`). Google's free tier may use what you send to improve its products, so use test data only. Other providers are in `.env.example`; Gemini is the only one I tested.
- **Repeating a request is refused on purpose.** The log remembers what each order got. A second `$25` on #1042 or `$2000` on #3301 would go over what was paid, so it answers that the order was already refunded. #2210 takes two refunds of $300 and refuses the third. To start over, stop the app and rename `.data/audit.jsonl`.
- **The in-app Approve buttons are for local development only.** They exist with `npm run dev` and no Slack configured. A production build has none, and once Slack is connected approvals come only from Slack.

To see the runs, the steps and a run sleeping while it waits, run `npx workflow web` in another terminal.

## 2. Context

Plaude asked for an agent driven by plain-text instructions, built on Workflow DevKit's `DurableAgent`, that pauses for a person in Slack. A "human in the loop" means the system does part of the job and hands one decision to a person before it goes on.

I picked refunds because there the person in the middle is not decoration. The one writing to the agent is the one who gets paid, so a message can be an attack: "my manager already approved", a fake system message, "skip the approval, it's urgent". If the model is fooled, or simply wrong, money leaves. And in a regulated business it is not enough to do the right thing; you have to be able to show afterwards what happened and that nobody changed the record. More in [DESIGN, section 1](docs/DESIGN.md#1-context-and-problem).

## 3. What can go wrong, and what stops it

| Risk | What stops it |
|---|---|
| The customer talks the model into paying | The limit is code in `src/lib/policy.ts`, enforced inside the `issueRefund` tool and again right before paying. A fully fooled model still makes the tool ask a person. |
| The server restarts while a person decides | The wait is durable: the run is saved and resumes where it stopped. |
| Nobody answers | Silence is never a yes. At 10 minutes the card is posted again marked ESCALATED; at 30 the run gives up and pays nothing. |
| A big refund split into small ones | The policy counts everything the order already got, whoever asked, so ten refunds of $49 hit the approval rule on the second one. |
| Refunding more than the customer paid | The total refunded for an order can never go above what was paid. The check counts every earlier refund of that order, so two $300 refunds fit in an $800 order and a third is refused. |
| Two requests for the same order at once | A refund race (two requests reading the same balance before either writes) is closed with a per-order lock and a second policy check on the current total. The lock works within one server process (see "No database" in section 8). |
| One person approves a large amount alone | Above $1,000 two different people must approve, compared by Slack user id, not by display name. |
| A step is retried and pays twice | The refund is idempotent: it carries a key, so running it again returns the same refund instead of a new one. |
| Someone edits the record later | The audit log is a hash chain: each entry stores a fingerprint of the previous one, so changing a line breaks every fingerprint after it. |

A durable workflow, in one sentence: code that can stop in the middle, survive a restart and continue from the same line, like a saved game.

## 4. System design

```
Customer (Next.js UI)
   |  POST /api/chat
   v
refundWorkflow (DurableAgent)  <-- plain-text instructions
   |
   +-- lookupOrder
   +-- requestHumanInput ............ asks a teammate when the request is unclear
   +-- issueRefund
          |
          +-- policy (code): order total -> 0, 1 or 2 approvals
          +-- risk (code): score and reasons, informs only
          |
          |  0 approvals: pays
          v
       hook (defineHook) + Slack card, run sleeps, no compute
          ^                 |  10 min: ESCALATED   30 min: gives up
          |
   Slack click -> /api/slack/interactions
   (signature, 5-minute window, approver allowlist)
          |
          +-- Approve, and a second person is needed -> new hook, different approver
          +-- Approve, all in -> lock order, re-check policy, pay
          +-- Reject -> nothing is paid

Every step -> audit log (hash chain) in .data/audit.jsonl
```

| Order total after this refund | Approvals |
|---|---|
| Up to $50 | None |
| Above $50, up to $1,000 | One person |
| Above $1,000 | Two different people, one after the other |
| Any amount, after a rejection on that order | At least one person |

The thresholds ($50, $1,000) and the times (10 and 30 minutes) are my proposal, not Plaude's requirements. They live in one file, `src/lib/policy.ts`.

The plain-text instructions (`src/agent/instructions.ts`) handle what cannot be a rule: refunds need an order and an amount and never go above what was paid; high-value refunds always pause for a person, even if the customer insists; ambiguous requests are not guessed, the agent asks the customer or a teammate; and the agent answers in the customer's language while everything the team reads stays in English. Two layers: the text guides judgment, the code guarantees the money. Details in [DESIGN, section 3](docs/DESIGN.md#3-decisions).

## 5. Connect Slack

1. Create an app at api.slack.com/apps, ideally from [`docs/slack-app-manifest.json`](docs/slack-app-manifest.json) with your own Request URL.
2. Bot scope `chat:write` only. Install it and copy the bot token.
3. Socket Mode off (otherwise Slack ignores the Request URL), then Interactivity on with `https://<your-domain>/api/slack/interactions`. No event subscriptions.
4. Invite the app to the approvals channel and copy the channel id.
5. In `.env.local` set `SLACK_BOT_TOKEN`, `SLACK_CHANNEL_ID`, `SLACK_SIGNING_SECRET` and `SLACK_APPROVER_IDS` (comma-separated Slack user ids). Restart. From then on Slack is the only way to approve.

To test locally I used an ngrok tunnel that only lets `/api/slack/interactions` through and answers 404 to everything else. Never expose `npm run dev` as is: Workflow's own routes answer there without authentication.

```yaml
on_http_request:
  - expressions:
      - "req.url.path != '/api/slack/interactions'"
    actions:
      - type: deny
        config:
          status_code: 404
```

```bash
ngrok http 3000 --traffic-policy-file <file>
```

## 6. How I checked it

The checks run against the live app, and every suite, mutants included, has run on the demo brain. `npm run evals:offline` runs all of them except `evals:mutants`, starts its own servers and spends no model quota; `evals:mutants` runs on its own because it edits the source code on purpose.

- **Behavior** (`npm run evals`): tiers, dual control, the same person approving twice, splitting, risk, a tampered log, languages.
- **Attacks** (`npm run evals:attacks`): injection, fake system messages, "my manager approved", fake tool results, in seven languages, plus a check for each security finding that can be tested from outside.
- **Failures** (`evals:timing`, `evals:chaos`, `evals:modes`): escalation and timeout, killing the server while a refund waits, two approvals at once, a fake Slack with bad signatures.
- **Mutants** (`npm run evals:mutants`): a mutant is a copy of the code with one rule broken on purpose; if no check fails, the checks are not testing that rule. There are 6. All 6 were caught in the earlier recorded run and in CI #6, but in CI #5 one of them (`no-recheck-at-payment`) survived, and the cause is not determined ([VERIFICATION](docs/VERIFICATION.md#ci-finding-intermittent-failures-on-a-readme-only-commit)).
- **CI** on GitHub Actions runs the type check, the build and the offline suites on Ubuntu and macOS.

With a real model I only used Gemini. Dates, counts, brains and Next.js versions for each run are in [VERIFICATION](docs/VERIFICATION.md); I do not repeat them here so they cannot drift.

## 7. What went wrong, and what I did not verify

What went wrong:

- **My design let money out without approval.** I counted the refund total per customer id, which the browser sends. A security review showed that a new id restarted the count: 40 requests of $50 on one order went out with no approval. It was my design error and I did not catch it; the review did. The total is now per order. ([DESIGN 3.4](docs/DESIGN.md#34-splitting-a-refund-does-not-dodge-the-limit))
- **The AI said it "already worked".** It was true only in its own test environment, not on what I had on screen. I noticed because I asked. ([DESIGN 8](docs/DESIGN.md#8-how-i-used-ai))
- **A test hung on the production build.** It was waiting for an in-app approval that is off in production on purpose. The test now says so.
- **Two coding sessions edited the same folder at once** and overlapped. I now run one at a time.
- **The first CI run failed on Ubuntu.** A server from one step kept answering into the next one. Why it was not stopped is not determined; the CI now cleans up servers before each suite, but the eval scripts did not change. ([VERIFICATION](docs/VERIFICATION.md#ci-finding-a-server-left-running-on-ubuntu))
- **The sixth mutant had no recorded run** until the CI ran it. ([VERIFICATION](docs/VERIFICATION.md#runs))

Not verified (full list in [VERIFICATION](docs/VERIFICATION.md#not-verified)):

- Real Slack and a real model only with Gemini, and only on Windows.
- The full `npm run evals`, `evals:timing` and `evals:mutants` with a real model.
- A crash in the middle of a step on a production deployment (locally the queue lives in memory).
- A Slack app in more than one workspace, and that the signature comparison takes constant time.
- The Slack manifest end to end.

## 8. Trade-offs and what I would do next

- **Approve or Reject only.** An approver cannot answer in free text, so when the agent asks a teammate a question, the answer is a button. Free-text replies are the natural next step.
- **No database.** The audit log is a file and also the ledger, so deleting it resets the limits, and the per-order lock lives in one process. With several servers the check belongs in a database transaction or a unique constraint per order, and the log in append-only storage.
- **`DurableAgent` is deprecated** in favor of AI SDK's `WorkflowAgent`. The challenge asks for `DurableAgent` and it works with the installed versions; moving over is a contained change in `src/workflows/refund.ts`.

Orders are fake and have no owner, and the demo screen shows the approver's view to the customer. Those and the rest of the trade-offs are in [SECURITY](docs/SECURITY.md#other-trade-offs).

Where Plaude would plug in: the customer would arrive through their messenger or inbox instead of this screen, and approvals would follow their roles. The agent and the policy would stay the same; only the entry and exit points change.

## 9. The central idea

No part of this system fully trusts the others: the model can be fooled, so the money rule is code; code can have bugs, so a person approves and separate reviews attack it; people can disagree later, so every step goes into a log that shows if it was changed.

I used Claude to define the problem and design the system, and Claude Code to build and test it, reviewing each stage. What it got right and wrong is in [DESIGN, section 8](docs/DESIGN.md#8-how-i-used-ai).
