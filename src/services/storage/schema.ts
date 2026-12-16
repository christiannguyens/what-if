/**
 * Validation and migration for stored simulations.
 *
 * Everything read back from localStorage or Supabase goes through
 * `parseStoredSimulation`. It never throws: an entry is either a valid
 * `Simulation`, an entry written by a newer version of the app (kept as-is,
 * hidden), or invalid (quarantined by the caller, never silently deleted).
 */
import { z } from "zod";
import type { Simulation } from "../../types/domain";

export const CURRENT_SCHEMA_VERSION = 1;

const provenance = z.enum(["user", "ai", "template", "calculated", "verified", "sample", "model"]);
const level = z.enum(["low", "medium", "high"]);
const num = z.number();
const maybeNum = num.nullable();

const range = {
  low: maybeNum,
  high: maybeNum,
  basis: z.string(),
  source: provenance,
};

const listItem = z.looseObject({ id: z.string(), text: z.string(), source: provenance });

const criterion = z.looseObject({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  weight: num,
  kind: z.enum(["rated", "cost", "time"]).optional(),
});

const scenario = z.looseObject({
  id: z.string(),
  slot: num,
  optionId: z.string().nullable(),
  name: z.string(),
  summary: z.string(),
  description: z.string(),
  benefits: z.array(listItem),
  drawbacks: z.array(listItem),
  cost: z.looseObject({ ...range, currency: z.string() }),
  time: z.looseObject({ ...range, hoursPerWeek: maybeNum }),
  assumptions: z.array(
    z.looseObject({ id: z.string(), text: z.string(), confidence: level, source: provenance, verificationNote: z.string().optional() }),
  ),
  risks: z.array(
    z.looseObject({ id: z.string(), text: z.string(), likelihood: level, impact: level, mitigation: z.string(), source: provenance }),
  ),
  ratings: z.array(
    z.looseObject({ criterionId: z.string(), value: maybeNum, rationale: z.string(), confidence: level, source: provenance }),
  ),
  milestones: z.array(z.looseObject({ id: z.string(), label: z.string(), startMonth: num, endMonth: num })),
  assessment: z.string(),
  missingInformation: z.array(z.string()),
  origin: provenance,
  userEdited: z.boolean(),
  generatedAt: z.string(),
});

const distribution = z.discriminatedUnion("kind", [
  z.looseObject({ kind: z.literal("triangular"), min: num, mode: num, max: num }),
  z.looseObject({ kind: z.literal("uniform"), min: num, max: num }),
  z.looseObject({ kind: z.literal("normal"), mean: num, sd: num, min: maybeNum, max: maybeNum }),
  z.looseObject({ kind: z.literal("fixed"), value: num }),
  z.looseObject({ kind: z.literal("quantiles"), points: z.array(z.looseObject({ p: num, value: num })), min: maybeNum, max: maybeNum }),
]);

const analysis = z.looseObject({
  seed: num,
  trials: num,
  baselineScenarioId: z.string().nullable(),
  weightUncertaintyPct: num,
  overrides: z.record(z.string(), z.looseObject({ distribution, source: provenance, note: z.string().optional() })),
});

const generation = z.looseObject({
  engine: z.enum(["ai", "template", "sample"]),
  model: z.string().nullable(),
  generatedAt: z.string(),
  caveats: z.array(z.string()),
  missingInformation: z.array(z.string()),
  warnings: z.array(z.string()),
});

const snapshot = z.looseObject({
  id: z.string(),
  takenAt: z.string(),
  reason: z.string(),
  scenarios: z.array(scenario),
  generation: generation.nullable(),
  analysis: analysis.optional(),
});

const simulation = z.looseObject({
  id: z.string().min(1),
  schemaVersion: z.literal(1),
  revision: z.number().int().nonnegative().optional(),
  title: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  isSample: z.boolean(),
  input: z.looseObject({
    title: z.string(),
    category: z.enum(["Career", "Education", "Finance", "Housing", "Business", "Personal", "Other"]),
    situation: z.string(),
    options: z.array(z.looseObject({ id: z.string(), label: z.string(), description: z.string() })),
    goals: z.array(z.string()),
    constraints: z.looseObject({
      budget: maybeNum,
      currency: z.string(),
      timeHorizonMonths: maybeNum,
      hoursPerWeek: maybeNum,
      riskTolerance: level,
      other: z.array(z.string()),
    }),
    criteria: z.array(criterion),
  }),
  scenarios: z.array(scenario),
  generation: generation.nullable(),
  analysis: analysis.optional(),
  history: z.array(snapshot).optional(),
});

export type StoredEntry =
  | { status: "ok"; simulation: Simulation; migrated: boolean }
  | { status: "newer"; id: string | null; version: number; raw: unknown }
  | { status: "invalid"; id: string | null; reason: string; raw: unknown };

function idOf(raw: unknown): string | null {
  return raw && typeof raw === "object" && typeof (raw as { id?: unknown }).id === "string" ? (raw as { id: string }).id : null;
}

/**
 * Upgrades older shapes to the current one. Version 1 is the first versioned
 * shape; entries written before `schemaVersion` existed are treated as 1, and
 * fields added later (`analysis`, `revision`, criterion `kind`) are optional.
 * Future migrations go here as `if (version === 1) { ...; version = 2 }`.
 */
function migrate(raw: Record<string, unknown>): { value: Record<string, unknown>; migrated: boolean } {
  let migrated = false;
  const value = { ...raw };
  if (value.schemaVersion === undefined) {
    value.schemaVersion = 1;
    migrated = true;
  }
  if (value.revision === undefined) value.revision = 0;
  return { value, migrated };
}

function describe(error: z.ZodError): string {
  const first = error.issues[0];
  if (!first) return "Unrecognized data.";
  const path = first.path.length ? first.path.join(".") : "entry";
  const more = error.issues.length > 1 ? ` (and ${error.issues.length - 1} more problem${error.issues.length > 2 ? "s" : ""})` : "";
  return `${path}: ${first.message}${more}`;
}

export function parseStoredSimulation(raw: unknown): StoredEntry {
  const id = idOf(raw);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { status: "invalid", id, reason: "Not a simulation object.", raw };
  }
  const version = (raw as { schemaVersion?: unknown }).schemaVersion;
  if (typeof version === "number" && version > CURRENT_SCHEMA_VERSION) {
    return { status: "newer", id, version, raw };
  }
  const { value, migrated } = migrate(raw as Record<string, unknown>);
  const parsed = simulation.safeParse(value);
  if (!parsed.success) return { status: "invalid", id, reason: describe(parsed.error), raw };
  return { status: "ok", simulation: parsed.data as unknown as Simulation, migrated };
}
