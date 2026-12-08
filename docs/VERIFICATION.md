# Verification

What was run, when, with which brain and on which Next.js version. The results are copied from those runs. Nothing on this page was rerun to write it, and no log files are kept in the repository. To get the current counts on the demo brain, run `npm run evals:offline`.

**Platform.** Every run on this page was on Windows, with Git Bash for the scripts. macOS and Linux have not been tested.

## Runs

| Date | Brain | Next.js | What ran | Result |
|---|---|---|---|---|
| November 6, 2026 | Demo brain | Not recorded | `npm run evals`, `evals:attacks`, `evals:timing`, `evals:chaos`, `evals:modes`, `evals:mutants` | evals 36 pass, 1 skipped (it needs a real model), attacks 81 pass, timing 8 pass, chaos 6 pass, modes 12 pass. Mutants: 5 caught on Nov 6 (recorded in 5b8857a); a sixth mutant was added later in a664917 and has not been run. |
| November 6, 2026 | Real model | Not recorded | By hand, with a real Slack workspace | A $2,000 refund on order #3301 asked for two approvers. Two different Slack accounts approved one after the other, told apart by `user.id`, and only then was the refund issued. The Slack app had only the `chat:write` scope, interactivity reached `/api/slack/interactions` over HTTP, and the ngrok tunnel let only that route through and answered 404 to everything else. |
| November 26, 2026 | Live model, `gemini-3.5-flash-lite` | 16.4.4 | The reject and follow-up checks of `npm run evals`, and `evals:attacks` | Reject and follow-up 9 of 9 pass, covering Spanish, Portuguese, French, German, Chinese and Arabic, and a follow-up in German. Attacks 81 pass. 177 model calls, no 429 (rate limit) answer. |
| November 27, 2026 | Demo brain | 16.4.6 | `npx tsc --noEmit`, `npx next build`, `npm run evals`, `evals:attacks`, `evals:timing`, `evals:chaos`, `evals:modes` | Type check and build pass. evals 36 pass, 1 skipped (it needs a real model), attacks 81 pass, timing 8 pass, chaos 6 pass, modes 12 pass. |
| December 7, 2026 | Gemini (the only model key configured; the model name was not recorded in the log) | 16.4.6 | By hand, with a real Slack workspace | Manual run, not reproducible from the repository: the only record is a local audit log that is gitignored. From the audit log of that run (`.data/audit.jsonl`), which is local and gitignored, so it is not in the repository. $2,000 on #3301 paid only after two different approvers; a repeat approval by the first approver was ignored; a request to skip approval was blocked. $25 on #1042 paid with no approval (under $50). Two $300 refunds on #2210, each approved by one person and paid. A $500 request on #2210 and a second $2,000 request on #3301 were blocked because each would have taken total refunds above what was paid for the order. Request texts were in English, Spanish and French (the log stores the first 160 characters of each message); amount and order were extracted correctly in all of them. The log records neither the model nor the replies sent to the customer. |

## Not verified

- `evals:mutants` and `evals:timing` with a real model. Both have only run on the demo brain.
- The full `npm run evals` with a real model on Next.js 16.4.6.
- Any model other than Gemini.
- The Slack app manifest (`docs/slack-app-manifest.json`) was accepted by Slack up to its review screen on December 7, 2026 (one scope, `chat:write`, and no events). No app was created from it, so it has not been tested end to end.
- That the Slack signature comparison takes constant time, and a Slack app installed in more than one workspace.
- A crash in the middle of a step on a production deployment (see the README's trade-offs).
- The scripts in `evals/tools/` changed on December 7, 2026 (`verify-offline.sh`, which now empties the Slack variables) have not been run again since.
- macOS and Linux: there is no CI, and no run on either.
- The upgrade to `workflow` 5.9.0 was not adopted (see "Known npm audit advisories" in [SECURITY.md](SECURITY.md)). Every run on this page was made at a commit whose lockfile pins `workflow` 5.3.0 and `@workflow/ai` 5.0.3; the lockfile does not prove what was installed in `node_modules` at run time.
