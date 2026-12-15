/**
 * Scenario generation service.
 *
 * Tries the AI endpoint when one is reachable, validates the response against
 * the shared contract, normalizes it into domain objects, and falls back to the
 * deterministic template generator on any failure, with a visible warning.
 */
import { isDerived } from "../../engine/derived";
import {
  AiGenerationResultSchema,
  GenerationRequestSchema,
  type GenerationEnvelope,
  type GenerationErrorCode,
  type GenerationRequest,
  type AiProvider,
  type HealthResponse,
} from "../../../supabase/functions/_shared/contract";
import type { DecisionInput, GenerationMeta, Scenario, Simulation } from "../../types/domain";
import { env, supabaseConfigured } from "../../lib/env";
import { nowIso } from "../../lib/id";
import { currentAccessToken } from "../supabase";
import { planTargets, targetFromScenario, type ScenarioTarget } from "../../engine/targets";
import { generateTemplateScenario, generateTemplateScenarios } from "../../engine/templateGenerator";
import { normalizeAiScenario } from "../../engine/normalize";

const REQUEST_TIMEOUT_MS = 180_000;
const HEALTH_TIMEOUT_MS = 6_000;

export class AiGenerationError extends Error {
  constructor(readonly code: GenerationErrorCode | "network" | "timeout", message: string) {
    super(message);
    this.name = "AiGenerationError";
  }
}

/** Thrown when the caller cancelled generation (e.g. the user left the page). Never falls back to the template. */
export class GenerationCancelledError extends Error {
  constructor() {
    super("Generation was cancelled.");
    this.name = "GenerationCancelledError";
  }
}

function throwIfCancelled(signal?: AbortSignal) {
  if (signal?.aborted) throw new GenerationCancelledError();
}

export type AiAvailability =
  | { available: true; model: string; endpoint: string; provider?: AiProvider }
  | { available: false; reason: string };

/** Display name of the model provider behind the AI endpoint. */
export function aiProviderLabel(provider: AiProvider | undefined): string {
  if (provider === "gemini") return "Gemini";
  if (provider === "anthropic") return "Claude";
  return "AI";
}

/**
 * Where the browser sends generation requests:
 *   1. VITE_AI_ENDPOINT, when set;
 *   2. the Supabase Edge Function, when Supabase is configured;
 *   3. otherwise /api/generate-scenarios on the same origin: the Vite dev
 *      proxy locally, or the Vercel Function in production. If nothing
 *      answers there, the health check fails and the app uses templates.
 */
export function resolveEndpoint(): string | null {
  if (env.aiDisabled) return null;
  if (env.aiEndpoint) return env.aiEndpoint;
  if (supabaseConfigured) return `${env.supabaseUrl!.replace(/\/$/, "")}/functions/v1/generate-scenarios`;
  return "/api/generate-scenarios";
}

async function authHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (supabaseConfigured) {
    const token = (await currentAccessToken()) ?? env.supabaseAnonKey!;
    headers.Authorization = `Bearer ${token}`;
    headers.apikey = env.supabaseAnonKey!;
  }
  return headers;
}

let availabilityPromise: Promise<AiAvailability> | null = null;

export function checkAiAvailability(force = false): Promise<AiAvailability> {
  if (!availabilityPromise || force) availabilityPromise = probe();
  return availabilityPromise;
}

async function probe(): Promise<AiAvailability> {
  if (env.aiDisabled) return { available: false, reason: "AI generation is disabled (VITE_AI_DISABLED)." };
  const endpoint = resolveEndpoint();
  if (!endpoint) return { available: false, reason: "No AI endpoint is configured for this build." };
  // The Supabase Edge Function only serves signed-in users.
  if (supabaseConfigured && !env.aiEndpoint && !(await currentAccessToken())) {
    return { available: false, reason: "Sign in to use AI generation." };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
  try {
    const res = await fetch(endpoint, { method: "GET", headers: await authHeaders(), signal: controller.signal });
    if (!res.ok) return { available: false, reason: `AI endpoint responded with ${res.status}.` };
    const body = (await res.json()) as Partial<HealthResponse>;
    if (body.available && body.model) return { available: true, model: body.model, endpoint, provider: body.provider };
    return { available: false, reason: body.reason ?? "The AI endpoint reports it is not configured." };
  } catch {
    return { available: false, reason: "The AI endpoint could not be reached." };
  } finally {
    clearTimeout(timer);
  }
}

function toRequest(
  input: DecisionInput,
  targets: ScenarioTarget[],
  others: Scenario[],
  mode: "all" | "single",
): GenerationRequest {
  const req: GenerationRequest = {
    mode,
    decision: {
      title: input.title.trim().slice(0, 300) || "Untitled decision",
      category: input.category,
      situation: input.situation.trim().slice(0, 6000),
      options: input.options
        .filter((o) => o.label.trim())
        .slice(0, 3)
        .map((o) => ({ label: o.label.trim().slice(0, 200), description: o.description.trim().slice(0, 2000) })),
      goals: input.goals.map((g) => g.trim()).filter(Boolean).slice(0, 12),
      constraints: {
        budget: input.constraints.budget,
        currency: input.constraints.currency || "USD",
        timeHorizonMonths: input.constraints.timeHorizonMonths,
        hoursPerWeek: input.constraints.hoursPerWeek,
        riskTolerance: input.constraints.riskTolerance,
        other: input.constraints.other.map((o) => o.trim()).filter(Boolean).slice(0, 12),
      },
      criteria: input.criteria.filter((c) => !isDerived(c)).slice(0, 12).map((c) => ({
        id: c.id,
        name: c.name.slice(0, 80),
        description: c.description.slice(0, 400),
        weight: c.weight,
      })),
    },
    targets: targets.map((t) => ({
      name: t.name,
      optionLabel: t.optionLabel,
      userAssumptions: t.userAssumptions.slice(0, 20),
    })),
    otherScenarios: others.slice(0, 2).map((s) => ({ name: s.name.slice(0, 120), summary: s.summary.slice(0, 1000) })),
  };
  // Validate locally first so malformed input fails fast with a clear message.
  const check = GenerationRequestSchema.safeParse(req);
  if (!check.success) throw new AiGenerationError("invalid_request", "Your decision is missing required information.");
  return req;
}

async function callAi(endpoint: string, request: GenerationRequest, cancel?: AbortSignal) {
  throwIfCancelled(cancel);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const onCancel = () => controller.abort();
  cancel?.addEventListener("abort", onCancel, { once: true });
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: "POST",
      headers: await authHeaders(),
      body: JSON.stringify(request),
      signal: controller.signal,
    });
  } catch {
    throwIfCancelled(cancel);
    if (controller.signal.aborted) throw new AiGenerationError("timeout", "The AI request timed out.");
    throw new AiGenerationError("network", "The AI endpoint could not be reached.");
  } finally {
    clearTimeout(timer);
    cancel?.removeEventListener("abort", onCancel);
  }

  let envelope: GenerationEnvelope;
  try {
    envelope = (await res.json()) as GenerationEnvelope;
  } catch {
    throw new AiGenerationError("invalid_output", `The AI endpoint returned an unreadable response (${res.status}).`);
  }
  if (!envelope || typeof envelope !== "object" || !("ok" in envelope)) {
    throw new AiGenerationError("invalid_output", "The AI endpoint returned an unexpected response.");
  }
  if (!envelope.ok) throw new AiGenerationError(envelope.error.code, envelope.error.message);

  // Never trust the wire: validate again on the client.
  const parsed = AiGenerationResultSchema.safeParse(envelope.result);
  if (!parsed.success) throw new AiGenerationError("invalid_output", "The AI response failed validation.");
  if (parsed.data.scenarios.length !== request.targets.length) {
    throw new AiGenerationError("invalid_output", "The AI returned the wrong number of scenarios.");
  }
  return { result: parsed.data, model: envelope.model, fallbackUsed: envelope.fallbackUsed };
}

export interface GenerationOutcome {
  scenarios: Scenario[];
  meta: GenerationMeta;
}

export interface GenerateOptions {
  /** When false, skip AI entirely and use the template generator. */
  useAi: boolean;
  /** Aborting it stops the request and rejects with GenerationCancelledError. */
  signal?: AbortSignal;
}

/** Generate all three scenarios for a decision. Never throws for AI failures. */
export async function generateAllScenarios(
  input: DecisionInput,
  options: GenerateOptions,
  existing: Scenario[] = [],
): Promise<GenerationOutcome> {
  const planned = planTargets(input);
  // Carry user-authored assumptions forward when regenerating everything.
  const targets = planned.map((t) => {
    const prev = existing.find((s) => s.slot === t.slot);
    return prev ? { ...t, userAssumptions: targetFromScenario(prev, input).userAssumptions } : t;
  });
  const warnings: string[] = [];

  if (options.useAi) {
    const availability = await checkAiAvailability();
    if (availability.available) {
      try {
        const request = toRequest(input, targets, [], "all");
        const { result, model, fallbackUsed } = await callAi(availability.endpoint, request, options.signal);
        const scenarios = result.scenarios.map((ai, i) => normalizeAiScenario(ai, targets[i], input, warnings));
        if (fallbackUsed) warnings.push(`The primary model declined; a fallback model (${model}) produced these scenarios.`);
        return {
          scenarios,
          meta: {
            engine: "ai",
            model,
            generatedAt: nowIso(),
            caveats: result.caveats.map((c) => c.trim()).filter(Boolean),
            missingInformation: result.missingInformation.map((c) => c.trim()).filter(Boolean),
            warnings,
          },
        };
      } catch (error) {
        if (error instanceof GenerationCancelledError) throw error;
        warnings.push(`AI generation failed: ${describeError(error)} Template scenarios are shown instead.`);
      }
    } else {
      warnings.push(`AI unavailable: ${availability.reason} Template scenarios are shown instead.`);
    }
  }

  throwIfCancelled(options.signal);
  return {
    scenarios: generateTemplateScenarios(targets, input),
    meta: {
      engine: "template",
      model: null,
      generatedAt: nowIso(),
      caveats: ["Template scenarios are built only from your inputs. They contain no outside knowledge or analysis."],
      missingInformation: [],
      warnings,
    },
  };
}

/** Regenerate one scenario in place, honoring the user's edited assumptions. */
export async function regenerateScenario(
  simulation: Simulation,
  scenarioId: string,
  options: GenerateOptions,
): Promise<{ scenario: Scenario; engine: "ai" | "template"; warnings: string[] }> {
  const current = simulation.scenarios.find((s) => s.id === scenarioId);
  if (!current) throw new Error("Scenario not found.");
  const target = targetFromScenario(current, simulation.input);
  const others = simulation.scenarios.filter((s) => s.id !== scenarioId);
  const warnings: string[] = [];

  if (options.useAi) {
    const availability = await checkAiAvailability();
    if (availability.available) {
      try {
        const request = toRequest(simulation.input, [target], others, "single");
        const { result } = await callAi(availability.endpoint, request, options.signal);
        const scenario = normalizeAiScenario(result.scenarios[0], target, simulation.input, warnings);
        return { scenario: { ...scenario, id: current.id }, engine: "ai", warnings };
      } catch (error) {
        if (error instanceof GenerationCancelledError) throw error;
        warnings.push(`AI regeneration failed: ${describeError(error)} The template generator was used instead.`);
      }
    } else {
      warnings.push(`AI unavailable: ${availability.reason}`);
    }
  }
  throwIfCancelled(options.signal);
  const scenario = generateTemplateScenario(target, simulation.input);
  return { scenario: { ...scenario, id: current.id }, engine: "template", warnings };
}

export function describeError(error: unknown): string {
  if (error instanceof AiGenerationError) {
    switch (error.code) {
      case "refusal":
        return "The model declined this request.";
      case "rate_limited":
        return "The AI provider is busy (rate limited).";
      case "timeout":
        return "The request took too long.";
      case "network":
        return "The AI endpoint could not be reached.";
      case "not_configured":
        return "AI credentials are not configured on the server.";
      default:
        return error.message.endsWith(".") ? error.message : `${error.message}.`;
    }
  }
  return error instanceof Error ? error.message : "Unknown error.";
}
