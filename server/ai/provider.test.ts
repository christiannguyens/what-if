import { describe, expect, it } from "vitest";
import { resolveProvider } from "./provider.ts";
import type { GeminiClient } from "./gemini.ts";

const fakeGemini = (): GeminiClient => ({ models: { generateContent: async () => ({}) as never, get: async () => ({}) } });

describe("resolveProvider", () => {
  it("prefers Gemini when its key is set", () => {
    const r = resolveProvider({ GEMINI_API_KEY: "k", ANTHROPIC_API_KEY: "a" }, { createGeminiClient: fakeGemini });
    expect(r.ok && r.provider.provider).toBe("gemini");
    expect(r.ok && r.provider.model).toBe("gemini-4-hydrogen");
  });

  it("honours GEMINI_MODEL and AI_PROVIDER", () => {
    const g = resolveProvider({ GEMINI_API_KEY: "k", GEMINI_MODEL: "gemini-other" }, { createGeminiClient: fakeGemini });
    expect(g.ok && g.provider.model).toBe("gemini-other");
    const a = resolveProvider({ AI_PROVIDER: "anthropic", GEMINI_API_KEY: "k", ANTHROPIC_API_KEY: "a" });
    expect(a.ok && a.provider.provider).toBe("anthropic");
  });

  it("is unavailable, with a reason, when nothing is configured (production)", () => {
    expect(resolveProvider({})).toMatchObject({ ok: false, reason: expect.stringContaining("GEMINI_API_KEY") });
    expect(resolveProvider({ AI_PROVIDER: "gemini" })).toMatchObject({ ok: false, provider: "gemini" });
    expect(resolveProvider({ AI_PROVIDER: "anthropic" })).toMatchObject({ ok: false, provider: "anthropic" });
    expect(resolveProvider({ AI_PROVIDER: "other" })).toMatchObject({ ok: false });
  });

  it("can be disabled", () => {
    expect(resolveProvider({ GEMINI_API_KEY: "k", AI_DISABLED: "true" })).toMatchObject({ ok: false });
    expect(resolveProvider({ GEMINI_API_KEY: "k", VITE_AI_DISABLED: "true" })).toMatchObject({ ok: false });
  });

  it("checks Claude credentials once, and caches the answer", async () => {
    let calls = 0;
    const ok = resolveProvider({ ANTHROPIC_API_KEY: "a" }, { anthropicHealthClient: { models: { retrieve: async () => { calls++; return {}; } } } });
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(await ok.provider.health()).toMatchObject({ available: true, provider: "anthropic" });
    await ok.provider.health();
    expect(calls).toBe(1);

    const bad = resolveProvider({ ANTHROPIC_API_KEY: "a" }, { anthropicHealthClient: { models: { retrieve: async () => { throw new Error("Could not resolve authentication method. Expected the apiKey to be set."); } } } });
    if (!bad.ok) return;
    const h = await bad.provider.health();
    expect(h.available).toBe(false);
    expect(h.reason).toMatch(/No Anthropic credentials/);
  });
});
