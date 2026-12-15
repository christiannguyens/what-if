/**
 * Server-side Claude call shared by the Vite dev proxy (Node) and the Supabase
 * Edge Function (Deno). Bare specifiers resolve through node_modules in Node
 * and through generate-scenarios/deno.json in Deno.
 */
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import {
  AI_MODEL,
  AiGenerationResultSchema,
  GenerationRequestSchema,
  SYSTEM_PROMPT,
  buildUserPrompt,
  type GenerationEnvelope,
} from "./contract.ts";

export async function generateScenarios(client: Anthropic, body: unknown): Promise<GenerationEnvelope> {
  const parsedRequest = GenerationRequestSchema.safeParse(body);
  if (!parsedRequest.success) {
    return fail("invalid_request", "The request did not match the expected shape.");
  }
  const req = parsedRequest.data;

  try {
    const response = await client.beta.messages.parse({
      model: AI_MODEL,
      // One scenario needs far less room than three; a lower cap also limits
      // what a single request can cost.
      max_tokens: req.mode === "single" ? 8000 : 16000,
      // Server-side fallback: if the model declines, the API retries on a
      // fallback model inside the same call.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: {
        effort: "medium",
        format: betaZodOutputFormat(AiGenerationResultSchema),
      },
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: buildUserPrompt(req) }],
    });

    if (response.stop_reason === "refusal") {
      return fail("refusal", "The model declined to generate scenarios for this decision.");
    }
    if (response.stop_reason === "max_tokens") {
      return fail("truncated", "The response was cut off before it was complete.");
    }
    const output = response.parsed_output;
    if (!output) {
      return fail("invalid_output", "The model response could not be parsed.");
    }
    if (output.scenarios.length !== req.targets.length) {
      return fail(
        "invalid_output",
        `Expected ${req.targets.length} scenario(s) but received ${output.scenarios.length}.`,
      );
    }
    const fallbackUsed = (response.usage.iterations ?? []).some((it) => it.type === "fallback_message");
    return { ok: true, result: output, model: response.model, fallbackUsed };
  } catch (error) {
    if (error instanceof Anthropic.RateLimitError) {
      return fail("rate_limited", "The AI provider is rate limiting requests. Try again shortly.");
    }
    if (error instanceof Anthropic.AuthenticationError) {
      return fail("not_configured", "The AI credentials on the server were rejected.");
    }
    // Fixed messages only: upstream error text can include request details.
    if (error instanceof Anthropic.BadRequestError) {
      return fail("upstream_error", "The AI provider rejected the request (400).");
    }
    if (error instanceof Anthropic.APIError) {
      return fail("upstream_error", `AI provider error${error.status ? ` (${error.status})` : ""}.`);
    }
    return fail("upstream_error", "The AI provider could not be reached.");
  }
}

function fail(code: Extract<GenerationEnvelope, { ok: false }>["error"]["code"], message: string): GenerationEnvelope {
  return { ok: false, error: { code, message } };
}
