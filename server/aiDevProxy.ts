/**
 * Vite plugin that exposes the AI endpoint during `npm run dev`, so Claude can
 * be used locally without deploying anything. Credentials stay in the Node
 * process; the browser only talks to /api/generate-scenarios.
 *
 * Provider selection (server/ai/provider.ts): GEMINI_API_KEY enables Gemini;
 * otherwise Claude, with credentials from ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN
 * or a profile from `ant auth login`. AI_PROVIDER forces one or the other.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import type { HealthResponse } from "../supabase/functions/_shared/contract.ts";
import { resolveProvider, type ProviderResolution } from "./ai/provider.ts";

const ROUTE = "/api/generate-scenarios";

export function aiDevProxy(env: Record<string, string>): Plugin {
  let resolution: ProviderResolution | null = null;

  function getProvider(): ProviderResolution {
    resolution ??= resolveProvider({ ...process.env, ...env }, { allowAnthropicProfile: true });
    return resolution;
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

    const p = getProvider();

    if (req.method === "GET") {
      const health: HealthResponse = p.ok
        ? await p.provider.health()
        : { available: false, model: null, provider: p.provider ?? undefined, reason: p.reason };
      return send(200, health);
    }
    if (req.method !== "POST") {
      return send(405, { ok: false, error: { code: "invalid_request", message: "Method not allowed." } });
    }
    // CSRF protection: another site open in the same browser must not be able
    // to spend the developer's credits. Browsers send Origin on every POST, and
    // a "simple" text/plain form post cannot set Content-Type: application/json.
    const origin = req.headers.origin;
    if (origin && !sameOrigin(origin, req.headers.host)) {
      return send(403, { ok: false, error: { code: "invalid_request", message: "Cross-origin requests are not allowed." } });
    }
    const type = (req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
    if (type !== "application/json") {
      return send(415, { ok: false, error: { code: "invalid_request", message: "Content-Type must be application/json." } });
    }
    if (!p.ok) {
      return send(503, { ok: false, error: { code: "not_configured", message: p.reason } });
    }

    let body: unknown;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      return send(400, { ok: false, error: { code: "invalid_request", message: "Body must be JSON." } });
    }

    const envelope = await p.provider.generate(body);
    if (!envelope.ok) {
      server_log(`[what-if ai] ${envelope.error.code}: ${envelope.error.message}`);
    }
    send(envelope.ok ? 200 : envelope.error.code === "invalid_request" ? 400 : 502, envelope);
  }
}

export function sameOrigin(origin: string, host: string | undefined): boolean {
  if (!host) return false;
  try {
    const o = new URL(origin);
    if (o.host === host) return true;
    // localhost and 127.0.0.1 name the same dev server.
    const loopback = (h: string) => h.replace(/^(localhost|127\.0\.0\.1|\[::1\])/, "loopback");
    return loopback(o.host) === loopback(host);
  } catch {
    return false;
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
