// Test helper, preloaded into the app with NODE_OPTIONS=--require. Logs the time
// and status of each Gemini call to COUNT_LOG, to check the evals' own pacing.
// With FAKE_429=1 it answers with Gemini's daily quota error and calls nothing.
// It never logs the key or the prompts.
const fs = require("node:fs");

const realFetch = globalThis.fetch;
const log = (status) =>
  fs.appendFileSync(process.env.COUNT_LOG, JSON.stringify({ t: Date.now(), status }) + "\n");

globalThis.fetch = async function (input, init) {
  const url = typeof input === "string" ? input : (input.url ?? String(input));
  if (!url.startsWith("https://generativelanguage.googleapis.com/")) return realFetch(input, init);
  if (process.env.FAKE_429) {
    log(429);
    return Response.json(
      {
        error: {
          code: 429,
          status: "RESOURCE_EXHAUSTED",
          message:
            "You exceeded your current quota. Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 500. Please retry in 2h35m27.018309103s.",
        },
      },
      { status: 429 },
    );
  }
  const res = await realFetch(input, init);
  log(res.status);
  return res;
};
