/**
 * Putting a trained model's output into a decision.
 *
 *  - A regression prediction or a forecast becomes a scenario's cost or
 *    duration: the range shows the model's interval and Monte Carlo draws
 *    from the model's own percentiles, kept at 0 or above
 *    (modelQuantilePoints, applyModelEstimate).
 *  - A classification becomes a criterion rating: 10 × the probability of
 *    the chosen class, or 10 × (1 − p) when that class is a bad outcome
 *    (applyModelRating). The rating keeps the usual confidence window in
 *    Monte Carlo; confidence is never "high", because a classifier's
 *    probabilities can be miscalibrated and have no interval of their own.
 *
 * Every value is labeled `source: "model"` with a note naming the model, so
 * the UI always shows that it was predicted, not observed.
 */
import type { CriterionRating, Level, QuantilePoint, Simulation } from "../types/domain";
import { analysisSettings, costKey, ratingKey, timeKey } from "./montecarlo/variables";
import { criterionKind } from "./derived";

export type ModelVerdict = "better" | "inconclusive" | "worse";

const round1 = (x: number) => Math.round(x * 10) / 10;
const round2 = (x: number) => Math.round(x * 100) / 100;

/** 0–10 rating from the probability of a class: 10·p if the class is a good outcome, else 10·(1 − p). */
export function probabilityToRating(p: number, favorable: boolean): number {
  const q = Math.min(1, Math.max(0, Number.isFinite(p) ? p : 0));
  return round1(10 * (favorable ? q : 1 - q));
}

/**
 * Default confidence for a rating taken from a classifier. Medium only when
 * the model beat its baseline on real data; otherwise low. Never high.
 */
export function defaultModelConfidence(verdict: ModelVerdict, provenance: "real" | "synthetic" | string): Level {
  return verdict === "better" && provenance === "real" ? "medium" : "low";
}

/** Criteria a model may rate: rated ones only (cost and duration criteria are calculated). */
export function linkableCriteria(sim: Simulation) {
  return sim.input.criteria.filter((c) => criterionKind(c) === "rated");
}

export interface ModelRatingLink {
  scenarioId: string;
  criterionId: string;
  /** Probability of `className`, 0–1. */
  probability: number;
  className: string;
  /** True when `className` is a good outcome for this criterion. */
  favorable: boolean;
  confidence: Level;
  /** Model name, version, verdict and data provenance, for the rationale. */
  modelLabel: string;
  warnings?: string[];
}

export interface ModelRatingResult {
  sim: Simulation;
  rating: number;
  previous: CriterionRating | undefined;
  /** A Monte Carlo override on this rating was removed, since it would hide the new value. */
  removedOverride: boolean;
}

export function applyModelRating(sim: Simulation, link: ModelRatingLink): ModelRatingResult {
  const criterion = sim.input.criteria.find((c) => c.id === link.criterionId);
  if (!criterion || criterionKind(criterion) !== "rated") throw new Error("A model can only set a rating for a rated criterion.");
  const scenario = sim.scenarios.find((s) => s.id === link.scenarioId);
  if (!scenario) throw new Error("That scenario no longer exists.");

  const rating = probabilityToRating(link.probability, link.favorable);
  const pct = Math.round(Math.min(1, Math.max(0, link.probability)) * 100);
  const previous = scenario.ratings.find((r) => r.criterionId === link.criterionId);
  const prevText = previous?.value != null && previous.source !== "model" ? ` Previous rating: ${previous.value} (${previous.source}).` : "";
  const caveats = link.warnings?.length ? ` Prediction warnings: ${link.warnings.join(" ")}` : "";
  const rationale =
    `Model: P(${link.className}) = ${pct}%, a ${link.favorable ? "good" : "bad"} outcome, so ${link.favorable ? "10 × p" : "10 × (1 − p)"} = ${rating}. ` +
    `${link.modelLabel}. Probabilities may be miscalibrated.${prevText}${caveats}`;
  const next: CriterionRating = { criterionId: link.criterionId, value: rating, rationale, confidence: link.confidence, source: "model" };

  const settings = analysisSettings(sim);
  const key = ratingKey(link.scenarioId, link.criterionId);
  const removedOverride = key in settings.overrides;
  const overrides = { ...settings.overrides };
  delete overrides[key];

  return {
    rating,
    previous,
    removedOverride,
    sim: {
      ...sim,
      scenarios: sim.scenarios.map((sc) =>
        sc.id !== link.scenarioId
          ? sc
          : {
              ...sc,
              userEdited: true,
              ratings: previous ? sc.ratings.map((r) => (r.criterionId === link.criterionId ? next : r)) : [...sc.ratings, next],
            },
      ),
      analysis: { ...settings, overrides },
    },
  };
}

export interface ModelEstimateLink {
  scenarioId: string;
  field: "cost" | "time";
  /** The model's percentiles, in the scenario's unit (its currency, or months). Not rounded. */
  points: QuantilePoint[];
  low: number;
  high: number;
  /** Sentence for the estimate's basis, e.g. "Model prediction 1,200 USD (…)". */
  basis: string;
  /** Short label for the Monte Carlo override. */
  note: string;
}

/**
 * A model's percentiles from its point value and prediction intervals: the
 * 80% interval gives P10 and P90, the 95% interval (when there is one) P2.5
 * and P97.5, and the point value stands in for the median. Multiplied by
 * `factor` (a unit conversion). Passed to Monte Carlo as they are, rather
 * than as a Normal fitted to them, so an uneven or heavy-tailed interval
 * keeps its shape.
 */
export function modelQuantilePoints(
  v: { value: number; lower80: number; upper80: number; lower95: number | null; upper95: number | null },
  factor = 1,
): QuantilePoint[] {
  const pts: QuantilePoint[] = [];
  if (v.lower95 != null && v.upper95 != null) pts.push({ p: 0.025, value: v.lower95 * factor });
  pts.push({ p: 0.1, value: v.lower80 * factor }, { p: 0.5, value: v.value * factor }, { p: 0.9, value: v.upper80 * factor });
  if (v.lower95 != null && v.upper95 != null) pts.push({ p: 0.975, value: v.upper95 * factor });
  // Intervals should nest around the point value; if they do not, keep the order anyway.
  for (let i = 1; i < pts.length; i++) pts[i].value = Math.max(pts[i].value, pts[i - 1].value);
  return pts;
}

/** Set a scenario's cost or duration from a model, with its distribution as a Monte Carlo override. */
export function applyModelEstimate(sim: Simulation, link: ModelEstimateLink): Simulation {
  const scenario = sim.scenarios.find((s) => s.id === link.scenarioId);
  if (!scenario) throw new Error("That scenario no longer exists.");
  const settings = analysisSettings(sim);
  const key = link.field === "cost" ? costKey(link.scenarioId) : timeKey(link.scenarioId);
  const range = { low: round2(Math.max(0, link.low)), high: round2(Math.max(0, link.high)), basis: link.basis, source: "model" as const };
  return {
    ...sim,
    scenarios: sim.scenarios.map((sc) =>
      sc.id !== link.scenarioId ? sc : link.field === "cost" ? { ...sc, userEdited: true, cost: { ...sc.cost, ...range } } : { ...sc, userEdited: true, time: { ...sc.time, ...range } },
    ),
    analysis: {
      ...settings,
      overrides: {
        ...settings.overrides,
        // Percentiles are never rounded, so a small spread stays small rather than becoming zero.
        [key]: { distribution: { kind: "quantiles", points: link.points.map((q) => ({ p: q.p, value: q.value })), min: 0, max: null }, source: "model", note: link.note },
      },
    },
  };
}
