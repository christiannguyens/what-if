// Supabase Edge Function: POST /functions/v1/generate-scenarios
//
// Deploy:
//   supabase secrets set ANTHROPIC_API_KEY=... AI_ALLOWED_ORIGINS=https://your-app.example
//   supabase functions deploy generate-scenarios
//
// Every call spends the owner's Claude credits, so the function:
//   - requires a signed-in Supabase user (the public anon key is not enough);
//   - answers CORS only for AI_ALLOWED_ORIGINS (comma-separated);
//   - limits requests per user and per IP (AI_RATE_LIMIT_PER_HOUR, default 20;
//     in memory, so per function instance: best effort, not a hard quota);
//   - caps output tokens (lower for regenerating one scenario).
// Also set a monthly spend limit in the Anthropic Console.
//
// GET reports availability with one cached models.retrieve call (no tokens).
import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "@supabase/supabase-js";
import { AI_MODEL, type HealthResponse } from "../_shared/contract.ts";
import { generateScenarios } from "../_shared/generate.ts";
import { createAnthropicHealthCheck } from "../_shared/anthropicHealth.ts";

const allowedOrigins = new Set(
  (Deno.env.get("AI_ALLOWED_ORIGINS") ?? "")
    .split(",")
    .map((o) => o.trim().replace(/\/$/, ""))
    .filter(Boolean),
);
const limitPerHour = Number(Deno.env.get("AI_RATE_LIMIT_PER_HOUR") ?? "20");
const windows = new Map<string, { count: number; resetAt: number }>();

function overLimit(key: string): number | null {
  if (!Number.isFinite(limitPerHour) || limitPerHour <= 0) return null;
  const now = Date.now();
  if (windows.size > 10_000) for (const [k, w] of windows) if (w.resetAt <= now) windows.delete(k);
  let w = windows.get(key);
  if (!w || w.resetAt <= now) {
    w = { count: 0, resetAt: now + 3_600_000 };
    windows.set(key, w);
  }
  w.count += 1;
  return w.count > limitPerHour ? Math.ceil((w.resetAt - now) / 1000) : null;
}

function cors(origin: string | null): Record<string, string> {
  if (!origin || !allowedOrigins.has(origin)) return { Vary: "Origin" };
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    Vary: "Origin",
  };
}

const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
const client = apiKey ? new Anthropic({ apiKey }) : null;
const health = client ? createAnthropicHealthCheck(client, AI_MODEL) : null;

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin");
  const headers = cors(origin);
  const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { ...headers, ...extra, "Content-Type": "application/json" } });
  const fail = (status: number, code: string, message: string, extra: Record<string, string> = {}) =>
    json({ ok: false, error: { code, message } }, status, extra);

  if (req.method === "OPTIONS") return new Response(null, { status: allowedOrigins.has(origin ?? "") ? 204 : 403, headers });

  if (req.method === "GET") {
    const body: HealthResponse = health
      ? await health()
      : { available: false, model: null, provider: "anthropic", reason: "ANTHROPIC_API_KEY secret is not set." };
    return json(body);
  }

  if (req.method !== "POST") return fail(405, "invalid_request", "Method not allowed.");
  if (origin && !allowedOrigins.has(origin)) return fail(403, "invalid_request", "Requests to this endpoint must come from the WHAT IF? app.");
  if ((req.headers.get("Content-Type") ?? "").split(";")[0].trim().toLowerCase() !== "application/json") {
    return fail(415, "invalid_request", "Content-Type must be application/json.");
  }
  if (!client) return fail(503, "not_configured", "AI generation is not configured on the server.");

  // Authenticate: a real user session, not the public anon key.
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!token || !supabaseUrl || !anonKey) return fail(401, "not_configured", "Sign in to use AI generation.");
  const { data, error } = await createClient(supabaseUrl, anonKey, { auth: { persistSession: false } }).auth.getUser(token);
  if (error || !data.user) return fail(401, "not_configured", "Sign in to use AI generation.");

  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  const retry = overLimit(`user:${data.user.id}`) ?? overLimit(`ip:${ip}`);
  if (retry != null) return fail(429, "rate_limited", "Too many AI requests. Try again later.", { "Retry-After": String(retry) });

  const length = Number(req.headers.get("Content-Length") ?? "0");
  if (length > 200_000) return fail(413, "invalid_request", "Request is too large.");
  let body: unknown;
  try {
    const text = await req.text();
    if (text.length > 200_000) return fail(413, "invalid_request", "Request is too large.");
    body = JSON.parse(text);
  } catch {
    return fail(400, "invalid_request", "Body must be JSON.");
  }

  const envelope = await generateScenarios(client, body);
  return json(envelope, envelope.ok ? 200 : envelope.error.code === "invalid_request" ? 400 : 502);
});
