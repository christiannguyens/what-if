/**
 * Uncertain variables derived from a simulation.
 *
 * Defaults come straight from data the user (or AI) already provided:
 *  - a criterion rating r with confidence spread s → Triangular(r−s, r, r+s) clipped to 0–10
 *  - a missing rating → Uniform(0, 10)
 *  - a cost/duration range [low, high] → Triangular(low, mid, high)
 *  - weights are fixed unless weight uncertainty is turned on (±p%)
 * Users can override any variable; overrides are stored on the simulation.
 */
import type { AnalysisSettings, Distribution, Provenance, Simulation } from "../../types/domain";
import { CONFIDENCE_SPREAD } from "../scoring";
import { sanitizeDistribution } from "./random";
import { scenarioLetter } from "../defaults";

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
  if (low == null && high == null) return null;
  if (low == null || high == null || low === high) return { kind: "fixed", value: (low ?? high)! };
  return { kind: "triangular", min: low, mode: (low + high) / 2, max: high };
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
      distribution: sanitizeDistribution(override?.distribution ?? v.defaultDistribution),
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
          ? { kind: "triangular", min: Math.max(0, w * (1 - pct)), mode: w, max: Math.min(100, w * (1 + pct)) }
          : { kind: "fixed", value: w },
      bounds: { min: 0, max: 100 },
      baseSource: "user",
    });
  }

  for (const s of sim.scenarios) {
    const letter = scenarioLetter(s.slot);
    for (const c of criteria) {
      const r = s.ratings.find((x) => x.criterionId === c.id);
      let dist: Distribution;
      if (!r || r.value == null) dist = { kind: "uniform", min: 0, max: 10 };
      else {
        const spread = CONFIDENCE_SPREAD[r.confidence] ?? 2;
        dist = { kind: "triangular", min: Math.max(0, r.value - spread), mode: r.value, max: Math.min(10, r.value + spread) };
      }
      push({
        key: ratingKey(s.id, c.id),
        kind: "rating",
        scenarioId: s.id,
        criterionId: c.id,
        label: `${s.name} — ${c.name} rating`,
        shortLabel: `${letter} · ${c.name}`,
        unit: "/10",
        defaultDistribution: dist,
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
