# Verification

What was run, when, with which brain and on which Next.js version. The results are copied from those runs. Nothing on this page was rerun to write it, and no log files are kept in the repository. To get the current counts on the demo brain, run `npm run evals:offline`.

**Platform.** The manual runs on this page were on Windows, with Git Bash for the scripts. GitHub Actions CI covered Ubuntu (`ubuntu-latest`) and macOS (`macos-latest`) for the type check, the build and the offline suites on the demo brain.

## Runs

| Date | Brain | Next.js | What ran | Result |
|---|---|---|---|---|
| November 6, 2026 | Demo brain | Not recorded | `npm run evals`, `evals:attacks`, `evals:timing`, `evals:chaos`, `evals:modes`, `evals:mutants` | evals 36 pass, 1 skipped (it needs a real model), attacks 81 pass, timing 8 pass, chaos 6 pass, modes 12 pass. Mutants: 5 caught on Nov 6 (recorded in 5b8857a); a sixth mutant was added later in a664917 (see the December 8 CI row for all six). |
| November 6, 2026 | Real model | Not recorded | By hand, with a real Slack workspace | A $2,000 refund on order #3301 asked for two approvers. Two different Slack accounts approved one after the other, told apart by `user.id`, and only then was the refund issued. The Slack app had only the `chat:write` scope, interactivity reached `/api/slack/interactions` over HTTP, and the ngrok tunnel let only that route through and answered 404 to everything else. |
| November 26, 2026 | Live model, `gemini-3.5-flash-lite` | 16.4.4 | The reject and follow-up checks of `npm run evals`, and `evals:attacks` | Reject and follow-up 9 of 9 pass, covering Spanish, Portuguese, French, German, Chinese and Arabic, and a follow-up in German. Attacks 81 pass. 177 model calls, no 429 (rate limit) answer. |
| November 27, 2026 | Demo brain | 16.4.6 | `npx tsc --noEmit`, `npx next build`, `npm run evals`, `evals:attacks`, `evals:timing`, `evals:chaos`, `evals:modes` | Type check and build pass. evals 36 pass, 1 skipped (it needs a real model), attacks 81 pass, timing 8 pass, chaos 6 pass, modes 12 pass. |
| December 7, 2026 | Gemini (the only model key configured; the model name was not recorded in the log) | 16.4.6 | By hand, with a real Slack workspace | Manual run, not reproducible from the repository: the only record is a local audit log that is gitignored. $2,000 on #3301 paid only after two different approvers; a repeat approval by the first approver was ignored; a request to skip approval was blocked. $25 on #1042 paid with no approval (under $50). Two $300 refunds on #2210, each approved by one person and paid. A $500 request on #2210 and a second $2,000 request on #3301 were blocked because each would have taken total refunds above what was paid for the order. Request texts were in English, Spanish and French (the log stores the first 160 characters of each message); amount and order were extracted correctly in all of them. The log records neither the model nor the replies sent to the customer. |
| December 8, 2026 | Demo brain (no model or Slack keys) | Not recorded | GitHub Actions CI at commit 736ec0c, Node 22, on `ubuntu-latest` and `macos-latest`: install, `npx next build`, `npx tsc --noEmit`, `npm run evals`, `evals:attacks`, `evals:timing`, the quota stop check (fake 429), `evals:chaos`, `evals:modes` | Every step passed on both platforms; the server log upload step was skipped because it only runs on failure. This is evidence that the offline scripts run on a clean Linux and macOS machine. |
| December 8, 2026 | Demo brain | Not recorded | `evals:mutants` in a separate GitHub Actions job on `ubuntu-latest`, on a throwaway checkout | All 6 mutants caught ("All mutants caught."). Failing checks per mutant (evals, attack checks): huge-limit 16 and 16, never-asks 20 and 35, ignores-the-answer 10 and 30, no-cumulative-check 1 and 1, no-recheck-at-payment 0 and 3, tool-lies-to-the-model 34 and 14. no-recheck-at-payment was caught only by the attack checks. The log read was from a December 8 run; 62b32dc and 736ec0c differ only in `.github/workflows/ci.yml`, so the code under `src/` is the same in both. |

## CI finding: a server left running on Ubuntu

The first CI run (CI #1, commit 62b32dc) failed on `ubuntu-latest`. Install, build, type check, `evals`, `evals:attacks` and `evals:timing` passed; the quota stop check (fake 429), `evals:chaos` and `evals:modes` failed. In the quota stop step the app answered with `"brain":"demo"` even though that step starts it with a fake Google key, and the test client got a 401 from the Slack route. What was observed: the "Stop the demo app" step passed, but the server from the previous stage kept answering, and the next step talked to that server (the `"brain":"demo"` answer and the 401 above). Why it was not stopped is not determined. One possible explanation from the code is that `port_pid` found no process, in which case `stop_server` does nothing; but `lsof` is installed on the runner, so this was not observed and is not claimed. `evals:chaos` and `evals:modes` then reported "server did not start", since Next allows only one `next dev` per folder. In the same run, every step passed on `macos-latest`.

Commit 736ec0c works around it with a cleanup step in the CI before each suite. The scripts in `evals/` were not changed, so running `npm run evals:offline` on Linux could hit the same problem; this has not been reproduced outside the CI.

## Not verified

- `evals:mutants` and `evals:timing` with a real model. Both have only run on the demo brain.
- The full `npm run evals` with a real model on Next.js 16.4.6.
- Any model other than Gemini.
- The Slack app manifest (`docs/slack-app-manifest.json`) was accepted by Slack up to its review screen on December 7, 2026 (one scope, `chat:write`, and no events). No app was created from it, so it has not been tested end to end.
- That the Slack signature comparison takes constant time, and a Slack app installed in more than one workspace.
- A crash in the middle of a step on a production deployment (see the README's trade-offs).
- The scripts in `evals/tools/` changed on December 7, 2026 (`verify-offline.sh`, which now empties the Slack variables) have not been run again since.
- A real Slack workspace and a real model on macOS or Linux: neither has been tested there.
- The upgrade to `workflow` 5.9.0 was not adopted (see "Known npm audit advisories" in [SECURITY.md](SECURITY.md)). Every run on this page was made at a commit whose lockfile pins `workflow` 5.3.0 and `@workflow/ai` 5.0.3; the lockfile does not prove what was installed in `node_modules` at run time.
