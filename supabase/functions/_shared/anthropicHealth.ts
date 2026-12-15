/**
 * Health check for Claude: one cached models.retrieve call (free, no tokens),
 * so "connected" means the server's credentials actually work.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { HealthResponse } from "./contract.ts";

export interface AnthropicModelsClient {
  models: { retrieve(model: string): Promise<unknown> };
}

export function createAnthropicHealthCheck(client: AnthropicModelsClient, model: string, now: () => number = Date.now) {
  let cached: { at: number; ttl: number; value: HealthResponse } | null = null;
  return async function health(): Promise<HealthResponse> {
    if (cached && now() - cached.at < cached.ttl) return cached.value;
    let value: HealthResponse;
    let ttl = 60_000;
    try {
      await client.models.retrieve(model);
      value = { available: true, model, provider: "anthropic" };
      ttl = 600_000;
    } catch (error) {
      const status = error instanceof Anthropic.APIError ? error.status : null;
      const reason =
        status === 401 || status === 403
          ? "The Anthropic credentials on the server were rejected."
          : status === 404
            ? `The Claude model "${model}" is not available to these credentials.`
            : status === 429
              ? "Anthropic's rate limit was reached."
              : status == null && error instanceof Error && /api key|auth|credential/i.test(error.message)
                ? "No Anthropic credentials found. Set ANTHROPIC_API_KEY or run `ant auth login`."
                : "Anthropic could not be reached from the server.";
      value = { available: false, model: null, provider: "anthropic", reason };
    }
    cached = { at: now(), ttl, value };
    return value;
  };
}
