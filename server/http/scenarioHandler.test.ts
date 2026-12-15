import { describe, expect, it, vi } from "vitest";
import { createRateLimiter, createScenarioHandler } from "./scenarioHandler.ts";
import type { ProviderResolution } from "../ai/provider.ts";
import { request as genRequest, result } from "../test/fixtures.ts";

const URL_ = "https://what-if.example.app/api/generate-scenarios";

function provider(): ProviderResolution & { ok: true } {
  return {
    ok: true,
    provider: {
      provider: "gemini",
      model: "gemini-x",
      health: vi.fn(async () => ({ available: true, model: "gemini-x", provider: "gemini" as const })),
      generate: vi.fn(async () => ({ ok: true as const, result: result(1), model: "gemini-x", fallbackUsed: false })),
    },
  };
}

function post(headers: Record<string, string>, body = JSON.stringify(genRequest("single"))) {
  return new Request(URL_, { method: "POST", headers, body });
}

const sameOrigin = { origin: "https://what-if.example.app", "content-type": "application/json" };

describe("scenario handler", () => {
  it("GET reports provider health, or why it is unavailable", async () => {
    const ok = createScenarioHandler({ resolve: provider });
    expect(await (await ok(new Request(URL_))).json()).toEqual({ available: true, model: "gemini-x", provider: "gemini" });
    const off = createScenarioHandler({ resolve: () => ({ ok: false, provider: null, reason: "No AI provider" }) });
    expect(await (await off(new Request(URL_))).json()).toMatchObject({ available: false, reason: "No AI provider" });
  });

  it("generates for same-origin JSON POSTs", async () => {
    const p = provider();
    const res = await createScenarioHandler({ resolve: () => p })(post(sameOrigin));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true });
    expect(p.provider.generate).toHaveBeenCalledOnce();
  });

  it("refuses other origins, missing Origin, and non-JSON bodies before calling the model", async () => {
    const p = provider();
    const handle = createScenarioHandler({ resolve: () => p, allowedOrigins: ["https://friend.example"] });
    expect((await handle(post({ ...sameOrigin, origin: "https://evil.example" }))).status).toBe(403);
    expect((await handle(post({ "content-type": "application/json" }))).status).toBe(403);
    expect((await handle(post({ ...sameOrigin, "content-type": "text/plain" }))).status).toBe(415);
    expect(p.provider.generate).not.toHaveBeenCalled();
    expect((await handle(post({ ...sameOrigin, origin: "https://friend.example" }))).status).toBe(200);
  });

  it("rejects oversized and invalid bodies", async () => {
    const handle = createScenarioHandler({ resolve: provider });
    expect((await handle(post(sameOrigin, "x".repeat(250_000)))).status).toBe(413);
    expect((await handle(post(sameOrigin, "{not json"))).status).toBe(400);
  });

  it("rate-limits per client IP", async () => {
    const handle = createScenarioHandler({ resolve: provider, rateLimiter: createRateLimiter(2, 60_000) });
    const from = (ip: string) => post({ ...sameOrigin, "x-forwarded-for": `${ip}, 10.0.0.1` });
    expect((await handle(from("1.1.1.1"))).status).toBe(200);
    expect((await handle(from("1.1.1.1"))).status).toBe(200);
    const limited = await handle(from("1.1.1.1"));
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("60");
    expect(await limited.json()).toMatchObject({ ok: false, error: { code: "rate_limited" } });
    expect((await handle(from("2.2.2.2"))).status).toBe(200);
  });

  it("returns 503 with the reason when no provider is configured", async () => {
    const handle = createScenarioHandler({ resolve: () => ({ ok: false, provider: "gemini", reason: "GEMINI_API_KEY is not set on the server." }) });
    const res = await handle(post(sameOrigin));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, error: { code: "not_configured" } });
  });

  it("rejects other methods", async () => {
    const res = await createScenarioHandler({ resolve: provider })(new Request(URL_, { method: "PUT" }));
    expect(res.status).toBe(405);
  });
});

describe("built Vercel function (api/generate-scenarios.js)", () => {
  it("loads and answers GET with a clear reason when no key is set", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.stubEnv("AI_PROVIDER", "");
    // A runtime path (not a literal) so TypeScript doesn't look for types of the generated file.
    const bundle = new URL("../../api/generate-scenarios.js", import.meta.url).href;
    const mod = (await import(/* @vite-ignore */ bundle)) as { GET: (r: Request) => Promise<Response>; POST: (r: Request) => Promise<Response> };
    const health = await (await mod.GET(new Request(URL_))).json();
    expect(health).toMatchObject({ available: false, reason: expect.stringContaining("GEMINI_API_KEY") });
    const res = await mod.POST(post({ origin: "https://evil.example", "content-type": "application/json" }));
    expect(res.status).toBe(403);
    vi.unstubAllEnvs();
  });
});
