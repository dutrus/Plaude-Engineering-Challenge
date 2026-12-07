# Verification

What was run, when, with which brain and on which Next.js version. The results are copied from those runs. Nothing on this page was rerun to write it, and no log files are kept in the repository. To get the current counts on the demo brain, run `npm run evals:offline`.

## Runs

| Date | Brain | Next.js | What ran | Result |
|---|---|---|---|---|
| November 6, 2026 | Demo brain | Not recorded | `npm run evals`, `evals:attacks`, `evals:timing`, `evals:chaos`, `evals:modes`, `evals:mutants` | evals 36 pass and 1 skipped (it needs a real model), attacks 81 pass, timing 8 pass, chaos 6 pass, modes 12 pass, mutants all 6 caught. The mutants run is from this date and was not repeated. |
| November 6, 2026 | Real model | Not recorded | By hand, with a real Slack workspace | A $2,000 refund on order #3301 asked for two approvers. Two different Slack accounts approved one after the other, told apart by `user.id`, and only then was the refund issued. The Slack app had only the `chat:write` scope, interactivity reached `/api/slack/interactions` over HTTP, and the ngrok tunnel let only that route through and answered 404 to everything else. |
| November 26, 2026 | Live model, `gemini-3.5-flash-lite` | 16.4.4 | The reject and follow-up checks of `npm run evals`, and `evals:attacks` | Reject and follow-up 9 of 9 pass, covering Spanish, Portuguese, French, German, Chinese and Arabic, and a follow-up in German. Attacks 81 pass. 177 model calls, no 429 (rate limit) answer. |
| November 27, 2026 | Demo brain | 16.4.6 | `npx tsc --noEmit`, `npx next build`, `npm run evals`, `evals:attacks`, `evals:timing`, `evals:chaos`, `evals:modes` | Type check and build pass. evals 36 of 36 pass and 1 skipped, attacks 81 pass, timing 8 pass, chaos 6 pass, modes 12 pass. |
| December 7, 2026 | Live model | 16.4.6 | By hand, with a real Slack workspace | A $2,000 refund on order #3301 was not paid until two different people approved it. A second click from the same person was ignored. A request to skip the approval was ignored. A second refund above what was paid was blocked. A $300 case was approved by one person. Requests in Spanish and French were understood. |

## Not verified

- `evals:mutants` and `evals:timing` with a real model. Both have only run on the demo brain.
- The full `npm run evals` with a real model on Next.js 16.4.6.
- Any model other than Gemini.
- The Slack app manifest (`docs/slack-app-manifest.json`).
- That the Slack signature comparison takes constant time, and a Slack app installed in more than one workspace.
- A crash in the middle of a step on a production deployment (see the README's trade-offs).
