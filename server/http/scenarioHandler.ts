/**
 * Web-standard (Request -> Response) handler for /api/generate-scenarios,
 * used by the Vercel function. GET reports availability; POST generates.
 *
 * A public endpoint that spends model quota needs basic abuse protection:
 *   - POST must come from this site's own origin (or AI_ALLOWED_ORIGINS);
 *     browsers always send Origin on POST, so other sites cannot use it.
 *   - JSON only, with a body size cap.
 *   - A per-IP request limit. It is per server instance (best effort): see
 *     DEPLOYMENT.md for stronger options.
 * None of this is authentication. Anyone can still script requests with a
 * forged Origin header, which is why DEPLOYMENT.md recommends a Gemini key
 * from a project without billing, so abuse can exhaust only free quota.
 */
import type { GenerationEnvelope, HealthResponse } from "../../supabase/functions/_shared/contract.ts";
import type { ProviderResolution } from "../ai/provider.ts";

const MAX_BODY_BYTES = 200_000;

export interface RateLimiter {
  /** Returns seconds until retry when the key is over its limit, else null. */
  hit(key: string): number | null;
}

export function createRateLimiter(limit: number, windowMs: number, now: () => number = Date.now): RateLimiter | null {
  if (!Number.isFinite(limit) || limit <= 0) return null;
  const windows = new Map<string, { count: number; resetAt: number }>();
  return {
    hit(key) {
      const t = now();
      if (windows.size > 10_000) {
        for (const [k, w] of windows) if (w.resetAt <= t) windows.delete(k);
      }
      let w = windows.get(key);
      if (!w || w.resetAt <= t) {
        w = { count: 0, resetAt: t + windowMs };
        windows.set(key, w);
      }
      w.count += 1;
      return w.count > limit ? Math.ceil((w.resetAt - t) / 1000) : null;
    },
  };
}

export interface ScenarioHandlerOptions {
  resolve: () => ProviderResolution;
  /** Extra origins allowed to POST, e.g. "https://what-if.example.com". */
  allowedOrigins?: string[];
  rateLimiter?: RateLimiter | null;
}

export function createScenarioHandler(options: ScenarioHandlerOptions) {
  const allowedOrigins = new Set((options.allowedOrigins ?? []).map((o) => o.trim().replace(/\/$/, "")).filter(Boolean));

  return async function handle(request: Request): Promise<Response> {
    const resolution = options.resolve();

    if (request.method === "GET" || request.method === "HEAD") {
      const health: HealthResponse = resolution.ok
        ? await resolution.provider.health()
        : { available: false, model: null, provider: resolution.provider ?? undefined, reason: resolution.reason };
      return json(health, 200);
    }
    if (request.method !== "POST") {
      return fail(405, "invalid_request", "Method not allowed.", { Allow: "GET, POST" });
    }

    if (!isAllowedOrigin(request, allowedOrigins)) {
      return fail(403, "invalid_request", "Requests to this endpoint must come from the WHAT IF? app.");
    }
    if (!(request.headers.get("content-type") ?? "").toLowerCase().includes("application/json")) {
      return fail(415, "invalid_request", "Body must be JSON (Content-Type: application/json).");
    }
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (declared > MAX_BODY_BYTES) {
      return fail(413, "invalid_request", "Request body is too large.");
    }

    const retryAfter = options.rateLimiter?.hit(clientIp(request)) ?? null;
    if (retryAfter != null) {
      return fail(
        429,
        "rate_limited",
        "Too many scenario requests from this network. Try again later, or use the template engine.",
        { "Retry-After": String(retryAfter) },
      );
    }

    if (!resolution.ok) {
      return fail(503, "not_configured", resolution.reason);
    }

    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) {
      return fail(413, "invalid_request", "Request body is too large.");
    }
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return fail(400, "invalid_request", "Body must be JSON.");
    }

    const envelope = await resolution.provider.generate(body);
    if (envelope.ok) return json(envelope, 200);
    const status =
      envelope.error.code === "invalid_request" ? 400 : envelope.error.code === "rate_limited" ? 429 : 502;
    return json(envelope, status);
  };
}

function isAllowedOrigin(request: Request, allowed: Set<string>): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  if (allowed.has(origin)) return true;
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return false;
  }
  const hosts = new Set<string>();
  try {
    hosts.add(new URL(request.url).host);
  } catch {
    /* relative URL: rely on headers below */
  }
  const forwarded = request.headers.get("x-forwarded-host");
  if (forwarded) hosts.add(forwarded.split(",")[0].trim());
  const host = request.headers.get("host");
  if (host) hosts.add(host.trim());
  return hosts.has(originHost);
}

function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return request.headers.get("x-real-ip")?.trim() || "unknown";
}

function json(body: unknown, status: number, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });
}

function fail(
  status: number,
  code: Extract<GenerationEnvelope, { ok: false }>["error"]["code"],
  message: string,
  headers: Record<string, string> = {},
): Response {
  const envelope: GenerationEnvelope = { ok: false, error: { code, message } };
  return json(envelope, status, headers);
}
