/**
 * Vite plugin that exposes the AI endpoint during `npm run dev`, so Claude can
 * be used locally without deploying anything. Credentials stay in the Node
 * process; the browser only talks to /api/generate-scenarios.
 *
 * Credential resolution follows the Anthropic SDK: ANTHROPIC_API_KEY,
 * ANTHROPIC_AUTH_TOKEN, or a profile from `ant auth login`.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import Anthropic from "@anthropic-ai/sdk";
import { AI_MODEL, type HealthResponse } from "../supabase/functions/_shared/contract.ts";
import { generateScenarios } from "../supabase/functions/_shared/generate.ts";

const ROUTE = "/api/generate-scenarios";

export function aiDevProxy(env: Record<string, string>): Plugin {
  let client: Anthropic | null = null;
  let unavailableReason: string | undefined;

  function getClient(): Anthropic | null {
    if (client) return client;
    if (env.VITE_AI_DISABLED === "true") {
      unavailableReason = "Disabled by VITE_AI_DISABLED.";
      return null;
    }
    try {
      const apiKey = env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY;
      client = apiKey ? new Anthropic({ apiKey }) : new Anthropic();
      return client;
    } catch (error) {
      unavailableReason =
        "No Anthropic credentials found. Set ANTHROPIC_API_KEY in .env or run `ant auth login`.";
      void error;
      return null;
    }
  }

  return {
    name: "what-if-ai-dev-proxy",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(ROUTE, (req: IncomingMessage, res: ServerResponse) => {
        void handle(req, res);
      });
    },
  };

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const send = (status: number, body: unknown) => {
      res.statusCode = status;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(body));
    };

    const c = getClient();

    if (req.method === "GET") {
      const health: HealthResponse = c
        ? { available: true, model: AI_MODEL }
        : { available: false, model: null, reason: unavailableReason };
      return send(200, health);
    }
    if (req.method !== "POST") {
      return send(405, { ok: false, error: { code: "invalid_request", message: "Method not allowed." } });
    }
    if (!c) {
      return send(503, { ok: false, error: { code: "not_configured", message: unavailableReason ?? "AI is not configured." } });
    }

    let body: unknown;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      return send(400, { ok: false, error: { code: "invalid_request", message: "Body must be JSON." } });
    }

    const envelope = await generateScenarios(c, body);
    if (!envelope.ok) {
      server_log(`[what-if ai] ${envelope.error.code}: ${envelope.error.message}`);
    }
    send(envelope.ok ? 200 : envelope.error.code === "invalid_request" ? 400 : 502, envelope);
  }
}

function server_log(message: string) {
  console.warn(message);
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 1_000_000) {
        reject(new Error("Body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
