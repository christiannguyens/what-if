/**
 * Vercel Function source for /api/generate-scenarios.
 *
 * `npm run build:api` bundles this file (with the shared contract) into
 * api/generate-scenarios.js, which Vercel deploys. npm packages stay external
 * and are traced from node_modules by Vercel. Edit this file, not the bundle.
 *
 * Server-side environment variables (Vercel project settings):
 *   GEMINI_API_KEY          required for AI generation
 *   GEMINI_MODEL            optional model override
 *   AI_PROVIDER             optional: "gemini" (default when the key is set) or "anthropic"
 *   ANTHROPIC_API_KEY       only when AI_PROVIDER=anthropic
 *   AI_ALLOWED_ORIGINS      optional extra origins allowed to POST (comma-separated)
 *   AI_RATE_LIMIT_PER_HOUR  optional per-IP limit per instance (default 20; 0 disables)
 */
import { resolveProvider, type ProviderResolution } from "../ai/provider.ts";
import { createRateLimiter, createScenarioHandler } from "../http/scenarioHandler.ts";

let resolution: ProviderResolution | null = null;

const rateLimit = Number(process.env.AI_RATE_LIMIT_PER_HOUR ?? "20");

const handler = createScenarioHandler({
  resolve: () => (resolution ??= resolveProvider(process.env)),
  allowedOrigins: (process.env.AI_ALLOWED_ORIGINS ?? "").split(","),
  rateLimiter: createRateLimiter(Number.isFinite(rateLimit) ? rateLimit : 20, 60 * 60 * 1000),
});

export function GET(request: Request): Promise<Response> {
  return handler(request);
}

export function POST(request: Request): Promise<Response> {
  return handler(request);
}
