import { describe, expect, it, vi } from "vitest";
import { ApiError, type GenerateContentResponse } from "@google/genai";
import { createGeminiHealthCheck, generateWithGemini, responseJsonSchema, type GeminiClient } from "./gemini.ts";
import { request, result } from "../test/fixtures.ts";

function fakeResponse(partial: Partial<GenerateContentResponse> & { text?: string }): GenerateContentResponse {
  return partial as GenerateContentResponse;
}

function client(impl: () => Promise<GenerateContentResponse>, get: () => Promise<unknown> = async () => ({})): GeminiClient {
  return { models: { generateContent: vi.fn(impl), get: vi.fn(get) } };
}

const ALLOWED = new Set([
  "$id", "$defs", "$ref", "$anchor", "type", "format", "title", "description", "enum", "items", "prefixItems",
  "minItems", "maxItems", "minimum", "maximum", "anyOf", "oneOf", "properties", "additionalProperties", "required",
  "propertyOrdering",
]);

function keywords(schema: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(schema)) schema.forEach((s) => keywords(s, out));
  else if (schema && typeof schema === "object") {
    for (const [k, v] of Object.entries(schema)) {
      out.add(k);
      if (k === "properties") Object.values(v as object).forEach((s) => keywords(s, out));
      else if (k !== "enum" && k !== "required" && k !== "type") keywords(v, out);
    }
  }
  return out;
}

describe("Gemini response schema", () => {
  it("uses only JSON Schema keywords Gemini supports", () => {
    const used = keywords(responseJsonSchema());
    expect([...used].filter((k) => !ALLOWED.has(k))).toEqual([]);
    expect(used.has("properties")).toBe(true);
  });

  it("keeps nullable fields nullable", () => {
    const schema = responseJsonSchema() as { properties: { scenarios: { items: { properties: { cost: { properties: { low: { type: unknown } } } } } } } };
    expect(schema.properties.scenarios.items.properties.cost.properties.low.type).toEqual(["number", "null"]);
  });
});

describe("generateWithGemini", () => {
  it("returns a validated envelope and sends the schema and system prompt", async () => {
    const c = client(async () => fakeResponse({ text: JSON.stringify(result(1)), candidates: [{ finishReason: "STOP" as never }], modelVersion: "gemini-x-001" }));
    const env = await generateWithGemini(c, "gemini-x", request("single"));
    expect(env).toMatchObject({ ok: true, model: "gemini-x-001", fallbackUsed: false });
    const params = vi.mocked(c.models.generateContent).mock.calls[0][0];
    expect(params.model).toBe("gemini-x");
    expect(params.config?.responseMimeType).toBe("application/json");
    expect(params.config?.responseJsonSchema).toBeTruthy();
    expect(String(params.config?.systemInstruction)).toContain("WHAT IF?");
    expect(params.config?.httpOptions?.retryOptions?.attempts).toBe(1);
  });

  it("rejects malformed requests without calling Gemini", async () => {
    const c = client(async () => fakeResponse({}));
    expect(await generateWithGemini(c, "m", { nope: true })).toMatchObject({ ok: false, error: { code: "invalid_request" } });
    expect(c.models.generateContent).not.toHaveBeenCalled();
  });

  it.each([
    ["blocked prompt", fakeResponse({ promptFeedback: { blockReason: "SAFETY" as never } }), "refusal"],
    ["safety stop", fakeResponse({ candidates: [{ finishReason: "SAFETY" as never }] }), "refusal"],
    ["max tokens", fakeResponse({ candidates: [{ finishReason: "MAX_TOKENS" as never }], text: "{" }), "truncated"],
    ["empty", fakeResponse({ candidates: [{ finishReason: "STOP" as never }], text: "" }), "invalid_output"],
    ["not JSON", fakeResponse({ candidates: [{ finishReason: "STOP" as never }], text: "hello" }), "invalid_output"],
    ["wrong shape", fakeResponse({ candidates: [{ finishReason: "STOP" as never }], text: '{"scenarios":[{}]}' }), "invalid_output"],
    ["wrong count", fakeResponse({ candidates: [{ finishReason: "STOP" as never }], text: JSON.stringify(result(2)) }), "invalid_output"],
  ])("maps %s to %s", async (_label, response, code) => {
    const env = await generateWithGemini(client(async () => response), "m", request("single"));
    expect(env).toMatchObject({ ok: false, error: { code } });
  });

  it.each([
    [429, "rate_limited"],
    [403, "not_configured"],
    [404, "not_configured"],
    [400, "upstream_error"],
    [500, "upstream_error"],
  ])("maps HTTP %i to %s without leaking the raw message", async (status, code) => {
    const c = client(async () => {
      throw new ApiError({ status, message: "secret upstream detail" });
    });
    const env = await generateWithGemini(c, "m", request("single"));
    expect(env).toMatchObject({ ok: false, error: { code } });
    expect(JSON.stringify(env)).not.toContain("secret upstream detail");
  });
});

describe("generateWithGemini retries", () => {
  const ok = () => fakeResponse({ text: JSON.stringify(result(1)), candidates: [{ finishReason: "STOP" as never }] });
  const err = (status: number) => new ApiError({ message: "x", status });

  it("retries a quick 503 once and returns the second answer", async () => {
    let calls = 0;
    const c = client(async () => {
      calls += 1;
      if (calls === 1) throw err(503);
      return ok();
    });
    const out = await generateWithGemini(c, "m", request("single"), { retryDelayMs: 0 });
    expect(out.ok).toBe(true);
    expect(c.models.generateContent).toHaveBeenCalledTimes(2);
  });

  it("gives up after one retry with a clear message", async () => {
    const c = client(async () => {
      throw err(503);
    });
    const out = await generateWithGemini(c, "m", request("single"), { retryDelayMs: 0 });
    expect(c.models.generateContent).toHaveBeenCalledTimes(2);
    expect(out).toMatchObject({ ok: false, error: { code: "upstream_error", message: expect.stringMatching(/busy \(503\), even after a retry/) } });
  });

  it("never retries a rate limit, and does not retry a slow failure", async () => {
    const limited = client(async () => {
      throw err(429);
    });
    expect(await generateWithGemini(limited, "m", request("single"), { retryDelayMs: 0 })).toMatchObject({ ok: false, error: { code: "rate_limited" } });
    expect(limited.models.generateContent).toHaveBeenCalledTimes(1);
    let t = 0;
    const slow = client(async () => {
      t += 60_000;
      throw err(503);
    });
    await generateWithGemini(slow, "m", request("single"), { retryDelayMs: 0, now: () => t });
    expect(slow.models.generateContent).toHaveBeenCalledTimes(1);
  });
});

describe("Gemini health check", () => {
  it("reports available when the model is reachable, and caches the result", async () => {
    let t = 0;
    const c = client(async () => fakeResponse({}));
    const health = createGeminiHealthCheck(c, "gemini-x", () => t);
    expect(await health()).toEqual({ available: true, model: "gemini-x", provider: "gemini" });
    t += 5 * 60_000;
    await health();
    expect(c.models.get).toHaveBeenCalledTimes(1);
    t += 6 * 60_000;
    await health();
    expect(c.models.get).toHaveBeenCalledTimes(2);
  });

  it("explains a rejected key or unknown model", async () => {
    const bad = client(async () => fakeResponse({}), async () => {
      throw new ApiError({ status: 403, message: "x" });
    });
    expect(await createGeminiHealthCheck(bad, "m")()).toMatchObject({ available: false, reason: expect.stringContaining("rejected") });
    const missing = client(async () => fakeResponse({}), async () => {
      throw new ApiError({ status: 404, message: "x" });
    });
    expect(await createGeminiHealthCheck(missing, "nope")()).toMatchObject({ available: false, reason: expect.stringContaining('"nope"') });
  });
});
