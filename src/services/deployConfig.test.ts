import { afterEach, describe, expect, it, vi } from "vitest";

// env.ts and the clients read import.meta.env when called or loaded, so each
// case stubs the build-time variables and re-imports the modules.
async function load(vars: Record<string, string | boolean>) {
  vi.resetModules();
  for (const [k, v] of Object.entries(vars)) vi.stubEnv(k, v as string);
  const analytics = await import("./analytics/analyticsClient");
  const ai = await import("./ai/scenarioService");
  return { analytics, ai };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("production configuration", () => {
  it("never points a production build at the visitor's localhost", async () => {
    const { analytics } = await load({ DEV: false, VITE_ANALYTICS_URL: "" });
    expect(analytics.analyticsBaseUrl()).toBeNull();
    expect(analytics.analyticsIsLocal()).toBe(false);
    await expect(analytics.analytics.health()).rejects.toMatchObject({ code: "not_configured" });
  });

  it("uses VITE_ANALYTICS_URL when set, without a trailing slash", async () => {
    const { analytics } = await load({ DEV: false, VITE_ANALYTICS_URL: "https://what-if-analytics.onrender.com/" });
    expect(analytics.analyticsBaseUrl()).toBe("https://what-if-analytics.onrender.com");
    expect(analytics.analyticsIsLocal()).toBe(false);
  });

  it("defaults to localhost:8000 only in development", async () => {
    const { analytics } = await load({ DEV: true, VITE_ANALYTICS_URL: "" });
    expect(analytics.analyticsBaseUrl()).toBe("http://localhost:8000");
    expect(analytics.analyticsIsLocal()).toBe(true);
  });

  it("sends AI requests to the same-origin function in production", async () => {
    const { ai } = await load({ DEV: false, VITE_AI_ENDPOINT: "", VITE_SUPABASE_URL: "", VITE_SUPABASE_ANON_KEY: "", VITE_AI_DISABLED: "" });
    expect(ai.resolveEndpoint()).toBe("/api/generate-scenarios");
  });

  it("lets VITE_AI_ENDPOINT override, and VITE_AI_DISABLED turn AI off", async () => {
    expect((await load({ DEV: false, VITE_AI_ENDPOINT: "https://example.com/gen" })).ai.resolveEndpoint()).toBe("https://example.com/gen");
    expect((await load({ DEV: false, VITE_AI_DISABLED: "true" })).ai.resolveEndpoint()).toBeNull();
  });

  it("labels the provider", async () => {
    const { ai } = await load({});
    expect(ai.aiProviderLabel("gemini")).toBe("Gemini");
    expect(ai.aiProviderLabel("anthropic")).toBe("Claude");
    expect(ai.aiProviderLabel(undefined)).toBe("AI");
  });
});
