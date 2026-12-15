// Supabase Edge Function: POST /functions/v1/generate-scenarios
//
// Deploy:
//   supabase secrets set ANTHROPIC_API_KEY=...
//   supabase functions deploy generate-scenarios
//
// GET returns availability so the app can show AI status without spending tokens.
import Anthropic from "@anthropic-ai/sdk";
import { AI_MODEL, type HealthResponse } from "../_shared/contract.ts";
import { generateScenarios } from "../_shared/generate.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");

  if (req.method === "GET") {
    const health: HealthResponse = apiKey
      ? { available: true, model: AI_MODEL, provider: "anthropic" }
      : { available: false, model: null, provider: "anthropic", reason: "ANTHROPIC_API_KEY secret is not set." };
    return json(health);
  }

  if (req.method !== "POST") return json({ ok: false, error: { code: "invalid_request", message: "Method not allowed." } }, 405);

  if (!apiKey) {
    return json({ ok: false, error: { code: "not_configured", message: "AI generation is not configured on the server." } }, 503);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: { code: "invalid_request", message: "Body must be JSON." } }, 400);
  }

  const client = new Anthropic({ apiKey });
  const envelope = await generateScenarios(client, body);
  return json(envelope, envelope.ok ? 200 : envelope.error.code === "invalid_request" ? 400 : 502);
});
