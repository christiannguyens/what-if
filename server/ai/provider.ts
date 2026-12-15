/**
 * Chooses the model provider for scenario generation from server-side
 * environment variables. Used by the Vite dev proxy and the Vercel function.
 *
 *   AI_PROVIDER     gemini | anthropic | (unset: auto)
 *   GEMINI_API_KEY  enables Gemini (preferred when AI_PROVIDER is unset)
 *   GEMINI_MODEL    optional model override
 *   ANTHROPIC_API_KEY enables Claude
 *   AI_DISABLED / VITE_AI_DISABLED = "true" turns AI off
 *
 * Keys are read on the server only. Never prefix them with VITE_.
 */
import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import { AI_MODEL, type AiProvider, type GenerationEnvelope, type HealthResponse } from "../../supabase/functions/_shared/contract.ts";
import { generateScenarios as generateWithClaude } from "../../supabase/functions/_shared/generate.ts";
import { DEFAULT_GEMINI_MODEL, createGeminiHealthCheck, generateWithGemini, type GeminiClient } from "./gemini.ts";
import { createAnthropicHealthCheck, type AnthropicModelsClient } from "../../supabase/functions/_shared/anthropicHealth.ts";

export interface ScenarioProvider {
  provider: AiProvider;
  model: string;
  health(): Promise<HealthResponse>;
  generate(body: unknown): Promise<GenerationEnvelope>;
}

export type ProviderResolution =
  | { ok: true; provider: ScenarioProvider }
  | { ok: false; provider: AiProvider | null; reason: string };

export interface ResolveOptions {
  /**
   * Local development only: let the Anthropic SDK find credentials on its own
   * (e.g. a profile from `ant auth login`) when ANTHROPIC_API_KEY is unset.
   */
  allowAnthropicProfile?: boolean;
  /** For tests. */
  createGeminiClient?: (apiKey: string) => GeminiClient;
  /** For tests: replaces the client used by the health check. */
  anthropicHealthClient?: AnthropicModelsClient;
}

type Env = Record<string, string | undefined>;

export function resolveProvider(env: Env, options: ResolveOptions = {}): ProviderResolution {
  const get = (name: string) => env[name]?.trim() || undefined;

  if (get("AI_DISABLED") === "true" || get("VITE_AI_DISABLED") === "true") {
    return { ok: false, provider: null, reason: "AI generation is disabled on the server." };
  }

  const requested = get("AI_PROVIDER")?.toLowerCase();
  const geminiKey = get("GEMINI_API_KEY");
  const anthropicKey = get("ANTHROPIC_API_KEY");

  let choice: AiProvider;
  if (requested === "gemini" || requested === "anthropic") {
    choice = requested;
  } else if (requested) {
    return { ok: false, provider: null, reason: `Unknown AI_PROVIDER "${requested}". Use "gemini" or "anthropic".` };
  } else if (geminiKey) {
    choice = "gemini";
  } else if (anthropicKey || options.allowAnthropicProfile) {
    choice = "anthropic";
  } else {
    return { ok: false, provider: null, reason: "No AI provider is configured on the server (set GEMINI_API_KEY)." };
  }

  if (choice === "gemini") {
    if (!geminiKey) return { ok: false, provider: "gemini", reason: "GEMINI_API_KEY is not set on the server." };
    const client = options.createGeminiClient?.(geminiKey) ?? new GoogleGenAI({ apiKey: geminiKey });
    const model = get("GEMINI_MODEL") ?? DEFAULT_GEMINI_MODEL;
    const health = createGeminiHealthCheck(client, model);
    return {
      ok: true,
      provider: { provider: "gemini", model, health, generate: (body) => generateWithGemini(client, model, body) },
    };
  }

  if (!anthropicKey && !options.allowAnthropicProfile) {
    return { ok: false, provider: "anthropic", reason: "ANTHROPIC_API_KEY is not set on the server." };
  }
  let client: Anthropic;
  try {
    client = anthropicKey ? new Anthropic({ apiKey: anthropicKey }) : new Anthropic();
  } catch {
    return {
      ok: false,
      provider: "anthropic",
      reason: "No Anthropic credentials found. Set ANTHROPIC_API_KEY or run `ant auth login`.",
    };
  }
  return {
    ok: true,
    provider: {
      provider: "anthropic",
      model: AI_MODEL,
      health: createAnthropicHealthCheck(options.anthropicHealthClient ?? client, AI_MODEL),
      generate: (body) => generateWithClaude(client, body),
    },
  };
}
