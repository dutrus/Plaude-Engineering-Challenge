import { anthropic } from "@ai-sdk/anthropic";
import { google } from "@ai-sdk/google";
import type { LanguageModelV3 } from "@ai-sdk/provider";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { gateway } from "ai";
import { createDemoModel } from "./demo-model";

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
