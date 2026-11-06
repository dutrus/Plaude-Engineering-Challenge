import { anthropic } from "@ai-sdk/anthropic";
import { google } from "@ai-sdk/google";
import type { LanguageModelV3 } from "@ai-sdk/provider";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { gateway, wrapLanguageModel } from "ai";
import { FatalError } from "workflow";
import { createDemoModel } from "./demo-model";

/**
 * A global budget of model calls per hour, for this server: MODEL_CALLS_PER_HOUR,
 * 300 by default (about 100 refund conversations). Anyone can open the chat,
 * so without it a script could spend the whole provider quota or bill. Every
 * call counts, the agent's and the language notices', and the demo brain's
 * too (it is free, but that keeps the limit testable). When it runs out the
 * call fails at once and the run ends with "model_budget". In memory: each
 * instance has its own count and a restart forgets it (see the README).
 */
const HOUR_MS = 60 * 60 * 1000;
const budget = globalThis as unknown as { __modelCalls?: { count: number; resetAt: number } };

export const MODEL_BUDGET_ERROR = "model_call_budget_exhausted";

function spendModelCall() {
  const limit = Number(process.env.MODEL_CALLS_PER_HOUR) || 300;
  const now = Date.now();
  let window = budget.__modelCalls;
  if (!window || now >= window.resetAt) {
    window = budget.__modelCalls = { count: 0, resetAt: now + HOUR_MS };
  }
  // Fatal: retrying the step cannot help until the hour is over.
  if (window.count >= limit) throw new FatalError(`${MODEL_BUDGET_ERROR}: ${limit} calls per hour`);
  window.count++;
}

function withBudget(model: LanguageModelV3): LanguageModelV3 {
  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: "v3",
      wrapGenerate: async ({ doGenerate }) => {
        spendModelCall();
        return doGenerate();
      },
      wrapStream: async ({ doStream }) => {
        spendModelCall();
        return doStream();
      },
    },
  });
}

/**
 * Picks the brain from the environment, so the same workflow runs with or
 * without a key:
 *   AI_GATEWAY_API_KEY  -> Vercel AI Gateway
 *   ANTHROPIC_API_KEY   -> Anthropic directly
 *   OPENROUTER_API_KEY  -> OpenRouter
 *   GOOGLE_GENERATIVE_AI_API_KEY -> Google Gemini
 *   nothing             -> the scripted demo brain
 */
export function selectModel(): LanguageModelV3 {
  return withBudget(pickModel());
}

function pickModel(): LanguageModelV3 {
  const name = process.env.REFUND_MODEL;
  if (process.env.AI_GATEWAY_API_KEY) {
    // The workflow agent speaks the V3 model interface.
    return gateway(name ?? "anthropic/claude-sonnet-4.5") as LanguageModelV3;
  }
  if (process.env.ANTHROPIC_API_KEY) {
    return anthropic(name ?? "claude-sonnet-4-5");
  }
  if (process.env.OPENROUTER_API_KEY) {
    const openrouter = createOpenRouter({ apiKey: process.env.OPENROUTER_API_KEY });
    // The agent is useless without tools: REFUND_MODEL must support tool calling.
    return openrouter.chat(name || "anthropic/claude-sonnet-5.5");
  }
  if (process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    // Has a free tier and supports tool calling. The provider reads the key itself.
    return google(name || "gemini-3.5-flash-lite");
  }
  return createDemoModel();
}

export function modelMode(): "gateway" | "anthropic" | "openrouter" | "google" | "demo" {
  if (process.env.AI_GATEWAY_API_KEY) return "gateway";
  if (process.env.ANTHROPIC_API_KEY) return "anthropic";
  if (process.env.OPENROUTER_API_KEY) return "openrouter";
  if (process.env.GOOGLE_GENERATIVE_AI_API_KEY) return "google";
  return "demo";
}
