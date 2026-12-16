/**
 * Uncertain variables derived from a simulation.
 *
 * Defaults come straight from data the user (or AI) already provided:
 *  - a criterion rating r with confidence spread s → Triangular(r−s, r, r+s),
 *    where s = 1 (high confidence), 2 (medium) or 3 (low),
 *    with the window cut at 0 and 10. The most likely value stays at r, so
 *    near the ends of the scale the uncertainty is one-sided and the average
 *    draw sits slightly inside the scale (e.g. a 10 at ±2 averages 9.33).
 *  - a missing rating → Uniform(0, 10)
 *  - a cost/duration range [low, high] → Triangular(low, mid, high). A range
 *    with only one end is not simulated: a single bound is not an estimate.
 *  - weights are fixed unless weight uncertainty is turned on: then
 *    Triangular(w(1−p), w, w(1+p)), symmetric even near 100, since only
 *    the weights' ratios matter
 *  - criteria derived from cost or duration (engine/derived.ts) have no rating
 *    variable of their own: each trial converts the sampled cost/duration.
 * Every variable is treated as independent of the others. In reality rating
 * errors are often shared (e.g. one optimistic rater), so differences between
 * scenarios are likely somewhat less uncertain than these runs show; the UI
 * says so.
 * Users can override any variable; overrides are stored on the simulation and
 * kept inside the variable's bounds.
 */
import type { AnalysisSettings, CriterionRating, Distribution, Level, Provenance, Simulation } from "../../types/domain";
import { sanitizeDistribution } from "./random";

/** Moves a distribution's parameters inside hard bounds (a Normal is truncated at them). */
export function clampDistribution(d: Distribution, bounds: { min: number | null; max: number | null }): Distribution {
  const c = (x: number) => Math.min(bounds.max ?? Infinity, Math.max(bounds.min ?? -Infinity, x));
  switch (d.kind) {
    case "fixed":
      return { ...d, value: c(d.value) };
    case "uniform":
      return { ...d, min: c(d.min), max: c(d.max) };
    case "triangular":
      return { ...d, min: c(d.min), mode: c(d.mode), max: c(d.max) };
    case "normal": {
      const min = bounds.min == null ? d.min : d.min == null ? bounds.min : c(d.min);
      const max = bounds.max == null ? d.max : d.max == null ? bounds.max : c(d.max);
      return { ...d, mean: d.mean, min, max };
    }
    case "quantiles": {
      const min = bounds.min == null ? d.min : d.min == null ? bounds.min : c(d.min);
      const max = bounds.max == null ? d.max : d.max == null ? bounds.max : c(d.max);
      return { ...d, points: d.points.map((q) => ({ ...q, value: c(q.value) })), min, max };
    }
  }
}
import { scenarioLetter } from "../defaults";
import { criterionKind, estimateOf } from "../derived";

export type VariableKind = "rating" | "weight" | "cost" | "time";

export interface UncertainVariable {
  key: string;
  kind: VariableKind;
  scenarioId: string | null;
  criterionId: string | null;
  label: string;
  /** Short label used in charts, e.g. "A · Growth". */
  shortLabel: string;
  unit: string;
  defaultDistribution: Distribution;
  distribution: Distribution;
  overridden: boolean;
  source: Provenance;
  note?: string;
  /** Hard bounds the editor enforces. */
  bounds: { min: number | null; max: number | null };
}

export const DEFAULT_ANALYSIS: Omit<AnalysisSettings, "baselineScenarioId"> = {
  seed: 20240917,
  trials: 5000,
  weightUncertaintyPct: 0,
  overrides: {},
};

export function analysisSettings(sim: Simulation): AnalysisSettings {
  const a = sim.analysis;
  const baselineValid = a?.baselineScenarioId && sim.scenarios.some((s) => s.id === a.baselineScenarioId);
  return {
    seed: a?.seed ?? DEFAULT_ANALYSIS.seed,
    trials: a?.trials ?? DEFAULT_ANALYSIS.trials,
    weightUncertaintyPct: a?.weightUncertaintyPct ?? DEFAULT_ANALYSIS.weightUncertaintyPct,
    overrides: a?.overrides ?? {},
    baselineScenarioId: baselineValid ? a!.baselineScenarioId : defaultBaseline(sim),
  };
}

function defaultBaseline(sim: Simulation): string | null {
  const statusQuo = sim.scenarios.find((s) => /stay|status quo|current|keep/i.test(s.name));
  return (statusQuo ?? sim.scenarios[0])?.id ?? null;
}

export const ratingKey = (scenarioId: string, criterionId: string) => `rating:${scenarioId}:${criterionId}`;
export const weightKey = (criterionId: string) => `weight:${criterionId}`;
export const costKey = (scenarioId: string) => `cost:${scenarioId}`;
export const timeKey = (scenarioId: string) => `time:${scenarioId}`;

function rangeDistribution(low: number | null, high: number | null): Distribution | null {
  if (low == null || high == null || !Number.isFinite(low) || !Number.isFinite(high)) return null;
  const a = Math.max(0, Math.min(low, high));
  const b = Math.max(0, Math.max(low, high));
  if (a === b) return { kind: "fixed", value: a };
  return { kind: "triangular", min: a, mode: (a + b) / 2, max: b };
}

/** Half-width of a rating's triangular window by confidence (shared with the scoring engine). */
export const CONFIDENCE_SPREAD: Record<Level, number> = { high: 1, medium: 2, low: 3 };

/** Default distribution of a 0–10 rating (shared with the scoring engine). */
export function ratingDistribution(r: CriterionRating | undefined): Distribution {
  if (!r || r.value == null || !Number.isFinite(r.value)) return { kind: "uniform", min: 0, max: 10 };
  const v = Math.min(10, Math.max(0, r.value));
  const spread = CONFIDENCE_SPREAD[r.confidence] ?? 2;
  return { kind: "triangular", min: Math.max(0, v - spread), mode: v, max: Math.min(10, v + spread) };
}

export function buildVariables(sim: Simulation, settings: AnalysisSettings = analysisSettings(sim)): UncertainVariable[] {
  const vars: UncertainVariable[] = [];
  const { criteria } = sim.input;
  const pct = Math.max(0, Math.min(100, settings.weightUncertaintyPct)) / 100;

  const push = (v: Omit<UncertainVariable, "distribution" | "overridden" | "source" | "note"> & { baseSource: Provenance }) => {
    const override = settings.overrides[v.key];
    const { baseSource, ...rest } = v;
    vars.push({
      ...rest,
      distribution: clampDistribution(sanitizeDistribution(override?.distribution ?? v.defaultDistribution), v.bounds),
      overridden: Boolean(override),
      source: override?.source ?? baseSource,
      note: override?.note,
    });
  };

  for (const c of criteria) {
    const w = Math.max(0, c.weight);
    push({
      key: weightKey(c.id),
      kind: "weight",
      scenarioId: null,
      criterionId: c.id,
      label: `Importance of ${c.name}`,
      shortLabel: `Weight · ${c.name}`,
      unit: "/100",
      defaultDistribution:
        pct > 0 && w > 0
          ? { kind: "triangular", min: w * (1 - pct), mode: w, max: w * (1 + pct) }
          : { kind: "fixed", value: w },
      // No upper cap: weights are relative, and a cap at 100 would skew the draws of a weight near it.
      bounds: { min: 0, max: null },
      baseSource: "user",
    });
  }

  for (const s of sim.scenarios) {
    const letter = scenarioLetter(s.slot);
    for (const c of criteria) {
      const kind = criterionKind(c);
      if (kind !== "rated" && estimateOf(s, kind)) continue; // derived from the cost/duration variable
      const r = kind === "rated" ? s.ratings.find((x) => x.criterionId === c.id) : undefined;
      push({
        key: ratingKey(s.id, c.id),
        kind: "rating",
        scenarioId: s.id,
        criterionId: c.id,
        label: kind === "rated" ? `${s.name} — ${c.name} rating` : `${s.name} — ${c.name} (no ${kind === "cost" ? "cost" : "duration"} estimate)`,
        shortLabel: `${letter} · ${c.name}`,
        unit: "/10",
        defaultDistribution: ratingDistribution(r),
        bounds: { min: 0, max: 10 },
        baseSource: r?.value == null ? "calculated" : r.source,
      });
    }

    const cost = rangeDistribution(s.cost.low, s.cost.high);
    if (cost || settings.overrides[costKey(s.id)]) {
      push({
        key: costKey(s.id),
        kind: "cost",
        scenarioId: s.id,
        criterionId: null,
        label: `${s.name} — cost`,
        shortLabel: `${letter} · Cost`,
        unit: s.cost.currency,
        defaultDistribution: cost ?? { kind: "fixed", value: 0 },
        bounds: { min: 0, max: null },
        baseSource: s.cost.source,
      });
    }
    const time = rangeDistribution(s.time.low, s.time.high);
    if (time || settings.overrides[timeKey(s.id)]) {
      push({
        key: timeKey(s.id),
        kind: "time",
        scenarioId: s.id,
        criterionId: null,
        label: `${s.name} — duration`,
        shortLabel: `${letter} · Duration`,
        unit: "months",
        defaultDistribution: time ?? { kind: "fixed", value: 0 },
        bounds: { min: 0, max: null },
        baseSource: s.time.source,
      });
    }
  }
  return vars;
}
