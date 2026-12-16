/**
 * Google Gemini provider for scenario generation.
 *
 * Uses the official @google/genai SDK with JSON-schema constrained output. The
 * response is validated with the same Zod schema as the Claude path, so the
 * browser receives an identical envelope whichever provider produced it.
 */
import { ApiError, type GenerateContentParameters, type GenerateContentResponse } from "@google/genai";
import { z } from "zod";
import {
  AiGenerationResultSchema,
  GenerationRequestSchema,
  SYSTEM_PROMPT,
  buildUserPrompt,
  type GenerationEnvelope,
  type GenerationErrorCode,
  type HealthResponse,
} from "../../supabase/functions/_shared/contract.ts";

/**
 * Default model. Override with GEMINI_MODEL. Model names change often: check
 * which models your key can use (and which are free) in Google AI Studio.
 */
export const DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen";

/** Upper bound on output tokens (includes any thinking tokens). */
const MAX_OUTPUT_TOKENS = { all: 32_768, single: 16_384 } as const;

/** Stay below the browser's 180 s timeout so the client gets a clean error. */
const REQUEST_TIMEOUT_MS = 170_000;

/** The subset of the SDK this module uses, so tests can pass a fake. */
export interface GeminiClient {
  models: {
    generateContent(params: GenerateContentParameters): Promise<GenerateContentResponse>;
    get(params: { model: string }): Promise<unknown>;
  };
}

/* ------------------------------------------------------------------------ */
/* Response schema                                                          */
/* ------------------------------------------------------------------------ */

/** JSON Schema keywords Gemini's `responseJsonSchema` accepts. */
const SUPPORTED_KEYWORDS = new Set([
  "$id", "$defs", "$ref", "$anchor", "type", "format", "title", "description", "enum",
  "items", "prefixItems", "minItems", "maxItems", "minimum", "maximum", "anyOf", "oneOf",
  "properties", "additionalProperties", "required", "propertyOrdering",
]);

/** Drops keywords Gemini does not support (e.g. `$schema`), recursively. */
export function toGeminiSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(toGeminiSchema);
  if (!schema || typeof schema !== "object") return schema;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema as Record<string, unknown>)) {
    if (!SUPPORTED_KEYWORDS.has(key)) continue;
    if (key === "properties" || key === "$defs") {
      // Keys here are property names, not keywords: keep all of them.
      out[key] = Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([name, sub]) => [name, toGeminiSchema(sub)]),
      );
    } else if (key === "enum" || key === "required" || key === "type" || key === "propertyOrdering") {
      out[key] = value;
    } else {
      out[key] = toGeminiSchema(value);
    }
  }
  return out;
}

let cachedSchema: unknown;
export function responseJsonSchema(): unknown {
  cachedSchema ??= toGeminiSchema(z.toJSONSchema(AiGenerationResultSchema));
  return cachedSchema;
}

/* ------------------------------------------------------------------------ */
/* Generation                                                               */
/* ------------------------------------------------------------------------ */

const BLOCKING_FINISH_REASONS = new Set([
  "SAFETY",
  "RECITATION",
  "BLOCKLIST",
  "PROHIBITED_CONTENT",
  "SPII",
  "IMAGE_SAFETY",
]);

/** "Busy, try again" statuses. Retried once; never 429 (that would spend quota). */
const RETRYABLE_STATUSES = new Set([500, 503]);
/** Only retry a quick failure, so a retry cannot push the function past its time limit. */
const RETRY_IF_FAILED_WITHIN_MS = 30_000;

export async function generateWithGemini(
  client: GeminiClient,
  model: string,
  body: unknown,
  opts: { retryDelayMs?: number; now?: () => number } = {},
): Promise<GenerationEnvelope> {
  const parsedRequest = GenerationRequestSchema.safeParse(body);
  if (!parsedRequest.success) {
    return fail("invalid_request", "The request did not match the expected shape.");
  }
  const req = parsedRequest.data;

  const params = {
    model,
    contents: [{ role: "user", parts: [{ text: buildUserPrompt(req) }] }],
    config: {
      systemInstruction: SYSTEM_PROMPT,
      responseMimeType: "application/json",
      responseJsonSchema: responseJsonSchema(),
      maxOutputTokens: MAX_OUTPUT_TOKENS[req.mode],
      // The SDK's own retries are off: the browser falls back to the
      // template engine, and blind retries would burn free-tier quota.
      httpOptions: { timeout: REQUEST_TIMEOUT_MS, retryOptions: { attempts: 1 } },
    },
  };
  const now = opts.now ?? Date.now;
  let response: GenerateContentResponse;
  const started = now();
  try {
    response = await client.models.generateContent(params);
  } catch (error) {
    // A quick 500/503 means Gemini was briefly overloaded and did no work:
    // wait a moment and try once more.
    if (!(error instanceof ApiError && RETRYABLE_STATUSES.has(error.status) && now() - started < RETRY_IF_FAILED_WITHIN_MS)) {
      return mapError(error, model);
    }
    await new Promise((resolve) => setTimeout(resolve, opts.retryDelayMs ?? 2_000));
    try {
      response = await client.models.generateContent(params);
    } catch (retryError) {
      return mapError(retryError, model);
    }
  }

  if (response.promptFeedback?.blockReason) {
    return fail("refusal", "Gemini declined to process this decision (the prompt was blocked by its safety filters).");
  }
  const candidate = response.candidates?.[0];
  const finish = candidate?.finishReason ?? "";
  if (finish === "MAX_TOKENS") {
    return fail("truncated", "The response was cut off before it was complete.");
  }
  if (BLOCKING_FINISH_REASONS.has(finish)) {
    return fail("refusal", "Gemini stopped generating because of its safety filters.");
  }

  const text = response.text;
  if (!text) return fail("invalid_output", "Gemini returned an empty response.");

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return fail("invalid_output", "Gemini's response was not valid JSON.");
  }
  const parsed = AiGenerationResultSchema.safeParse(json);
  if (!parsed.success) {
    return fail("invalid_output", "Gemini's response did not match the expected structure.");
  }
  if (parsed.data.scenarios.length !== req.targets.length) {
    return fail(
      "invalid_output",
      `Expected ${req.targets.length} scenario(s) but received ${parsed.data.scenarios.length}.`,
    );
  }
  return { ok: true, result: parsed.data, model: response.modelVersion ?? model, fallbackUsed: false };
}

function mapError(error: unknown, model: string): GenerationEnvelope {
  if (error instanceof ApiError) {
    if (error.status === 429) {
      return fail("rate_limited", "Gemini's rate limit or free-tier quota was reached. Try again later.");
    }
    if (error.status === 401 || error.status === 403) {
      return fail("not_configured", "The Gemini API key on the server was rejected.");
    }
    if (error.status === 404) {
      return fail("not_configured", `The Gemini model "${model}" was not found. Check GEMINI_MODEL.`);
    }
    if (error.status === 400) {
      return fail("upstream_error", "Gemini rejected the request (400).");
    }
    if (error.status === 503 || error.status === 500) {
      return fail("upstream_error", `Gemini is busy (${error.status}), even after a retry. Try again in a minute.`);
    }
    return fail("upstream_error", `Gemini returned an error (${error.status}).`);
  }
  if (error instanceof Error && /abort|timeout|timed out/i.test(`${error.name} ${error.message}`)) {
    return fail("upstream_error", "Gemini took too long to respond.");
  }
  return fail("upstream_error", "Gemini could not be reached.");
}

function fail(code: GenerationErrorCode, message: string): GenerationEnvelope {
  return { ok: false, error: { code, message } };
}

/* ------------------------------------------------------------------------ */
/* Health                                                                   */
/* ------------------------------------------------------------------------ */

/**
 * Confirms the key works and the model exists with one metadata request
 * (models.get does not generate content). Results are cached per instance:
 * successes for 10 minutes, failures for 1 minute.
 */
export function createGeminiHealthCheck(client: GeminiClient, model: string, now: () => number = Date.now) {
  let cached: { at: number; ttl: number; value: HealthResponse } | null = null;
  return async function health(): Promise<HealthResponse> {
    if (cached && now() - cached.at < cached.ttl) return cached.value;
    let value: HealthResponse;
    let ttl = 60_000;
    try {
      await client.models.get({ model });
      value = { available: true, model, provider: "gemini" };
      ttl = 600_000;
    } catch (error) {
      const status = error instanceof ApiError ? error.status : null;
      const reason =
        status === 400 || status === 401 || status === 403
          ? "The Gemini API key on the server was rejected."
          : status === 404
            ? `The Gemini model "${model}" was not found. Check GEMINI_MODEL.`
            : status === 429
              ? "Gemini's rate limit or free-tier quota was reached."
              : "Gemini could not be reached from the server.";
      value = { available: false, model: null, provider: "gemini", reason };
    }
    cached = { at: now(), ttl, value };
    return value;
  };
}
