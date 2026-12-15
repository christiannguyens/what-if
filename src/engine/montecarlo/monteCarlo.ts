/**
 * Monte Carlo simulation of scenario outcomes.
 *
 * Each trial draws every uncertain variable once and recomputes:
 *   score_s = Σ_c w_c · r_{s,c} / Σ_c w_c × 10      (0–100, same formula as the scoring engine)
 *   cost_s, duration_s                               (when estimated)
 * For criteria derived from cost or duration, r_{s,c} is computed from that
 * trial's cost_s or duration_s (engine/derived.ts).
 * Weights are shared across scenarios within a trial: priorities are the
 * person's, not the scenario's.
 *
 * Every variable has its own random stream, seeded from the run seed and the
 * variable's key, so the same seed reproduces a run exactly and editing one
 * input does not reshuffle the draws of the others.
 */
import type { AnalysisSettings, Simulation } from "../../types/domain";
import { Rng, sample, streamSeed } from "./random";
import { analysisSettings, buildVariables, type UncertainVariable } from "./variables";
import { criterionKind, derivedRating, derivedScale, type DerivedScale } from "../derived";

export const MIN_TRIALS = 100;
export const MAX_TRIALS = 50_000;

export interface Stats {
  mean: number;
  sd: number;
  min: number;
  max: number;
  p5: number;
  p10: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
  p95: number;
}

export interface ScenarioOutcome {
  scenarioId: string;
  slot: number;
  name: string;
  score: Stats;
  cost: Stats | null;
  costCurrency: string;
  time: Stats | null;
  /** Share of trials in which this scenario scored highest (ties split). */
  winProbability: number;
}

export interface Comparison {
  baselineId: string;
  alternativeId: string;
  /** Distribution of (alternative − baseline) score. */
  diff: Stats;
  /** Share of trials in which the alternative scored higher; exact ties count as half, as in win probabilities. */
  probAlternativeBetter: number;
  histogram: Array<{ x0: number; x1: number; count: number }>;
}

export interface Layout {
  variables: UncertainVariable[];
  scenarioIds: string[];
  /** weightIndex[c] → variable index of criterion c's weight. */
  weightIndex: number[];
  /** ratingIndex[s][c] → variable index, or -1 when the rating is derived from cost/duration. */
  ratingIndex: number[][];
  /** derived[c] → scale for criteria derived from cost or duration, else null. */
  derived: Array<DerivedScale | null>;
  costIndex: Array<number | null>;
  timeIndex: Array<number | null>;
}

export interface MonteCarloResult {
  seed: number;
  trials: number;
  elapsedMs: number;
  settings: AnalysisSettings;
  layout: Layout;
  scenarios: ScenarioOutcome[];
  comparisons: Comparison[];
  scoreHistogram: { bins: Array<{ x0: number; x1: number }>; counts: Record<string, number[]> };
  /** Raw draws, index-aligned with layout.variables. */
  variableSamples: Float64Array[];
  scoreSamples: Float64Array[];
  costSamples: Array<Float64Array | null>;
  timeSamples: Array<Float64Array | null>;
}

export function buildLayout(sim: Simulation, settings: AnalysisSettings): Layout {
  const variables = buildVariables(sim, settings);
  const indexOf = new Map(variables.map((v, i) => [v.key, i]));
  const criteria = sim.input.criteria;
  return {
    variables,
    scenarioIds: sim.scenarios.map((s) => s.id),
    weightIndex: criteria.map((c) => indexOf.get(`weight:${c.id}`)!),
    ratingIndex: sim.scenarios.map((s) => criteria.map((c) => indexOf.get(`rating:${s.id}:${c.id}`) ?? -1)),
    derived: criteria.map((c) => {
      const kind = criterionKind(c);
      return kind === "rated" ? null : derivedScale(kind, sim.scenarios, sim.input.constraints);
    }),
    costIndex: sim.scenarios.map((s) => indexOf.get(`cost:${s.id}`) ?? null),
    timeIndex: sim.scenarios.map((s) => indexOf.get(`time:${s.id}`) ?? null),
  };
}

function clampToBounds(x: number, v: UncertainVariable): number {
  if (v.bounds.min != null && x < v.bounds.min) return v.bounds.min;
  if (v.bounds.max != null && x > v.bounds.max) return v.bounds.max;
  return x;
}

/** Score every scenario for one set of variable values. */
export function scoresAt(layout: Layout, values: ArrayLike<number>, out: number[] = []): number[] {
  let totalW = 0;
  for (const wi of layout.weightIndex) totalW += Math.max(0, values[wi]);
  for (let s = 0; s < layout.ratingIndex.length; s++) {
    if (totalW <= 0) {
      out[s] = 0;
      continue;
    }
    let acc = 0;
    const row = layout.ratingIndex[s];
    for (let c = 0; c < row.length; c++) {
      let rating: number;
      if (row[c] >= 0) rating = values[row[c]];
      else {
        const scale = layout.derived[c];
        const vi = scale?.kind === "cost" ? layout.costIndex[s] : layout.timeIndex[s];
        // No scale means every estimate is zero, which rates 10 (as in scoring.ts).
        rating = vi == null ? 5 : scale ? derivedRating(values[vi], scale) : 10;
      }
      acc += Math.max(0, values[layout.weightIndex[c]]) * rating;
    }
    out[s] = (acc / totalW) * 10;
  }
  return out;
}

export function computeStats(values: Float64Array): Stats {
  const n = values.length;
  if (n === 0) return { mean: 0, sd: 0, min: 0, max: 0, p5: 0, p10: 0, p25: 0, p50: 0, p75: 0, p90: 0, p95: 0 };
  const sorted = Float64Array.from(values).sort();
  let sum = 0;
  for (let i = 0; i < n; i++) sum += sorted[i];
  const mean = sum / n;
  let sq = 0;
  for (let i = 0; i < n; i++) sq += (sorted[i] - mean) ** 2;
  const q = (p: number) => {
    // Linear interpolation between closest ranks (type 7, as in NumPy/R default).
    const h = (n - 1) * p;
    const lo = Math.floor(h);
    const hi = Math.min(n - 1, lo + 1);
    return sorted[lo] + (h - lo) * (sorted[hi] - sorted[lo]);
  };
  return {
    mean,
    sd: n > 1 ? Math.sqrt(sq / (n - 1)) : 0,
    min: sorted[0],
    max: sorted[n - 1],
    p5: q(0.05),
    p10: q(0.1),
    p25: q(0.25),
    p50: q(0.5),
    p75: q(0.75),
    p90: q(0.9),
    p95: q(0.95),
  };
}

function histogram(values: Float64Array, bins: Array<{ x0: number; x1: number }>): number[] {
  const counts = new Array(bins.length).fill(0);
  if (bins.length === 0) return counts;
  const lo = bins[0].x0;
  const width = bins[0].x1 - bins[0].x0;
  for (let i = 0; i < values.length; i++) {
    let b = Math.floor((values[i] - lo) / width);
    if (b < 0) b = 0;
    if (b >= bins.length) b = bins.length - 1;
    counts[b]++;
  }
  return counts;
}

function makeBins(min: number, max: number, target = 40): Array<{ x0: number; x1: number }> {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  if (max - min < 1e-9) {
    return [{ x0: min - 0.5, x1: max + 0.5 }];
  }
  const raw = (max - min) / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const start = Math.floor(min / step) * step;
  const bins: Array<{ x0: number; x1: number }> = [];
  for (let x = start; x < max + 1e-9; x += step) bins.push({ x0: x, x1: x + step });
  return bins;
}

export function runMonteCarlo(sim: Simulation, override?: Partial<AnalysisSettings>): MonteCarloResult {
  const started = typeof performance !== "undefined" ? performance.now() : Date.now();
  const settings: AnalysisSettings = { ...analysisSettings(sim), ...override };
  const trials = Math.max(MIN_TRIALS, Math.min(MAX_TRIALS, Math.round(settings.trials)));
  const layout = buildLayout(sim, settings);
  const { variables } = layout;
  const streams = variables.map((v) => new Rng(streamSeed(settings.seed, v.key)));
  const S = sim.scenarios.length;

  const variableSamples = variables.map(() => new Float64Array(trials));
  const scoreSamples = sim.scenarios.map(() => new Float64Array(trials));
  const wins = new Array(S).fill(0);
  const values = new Float64Array(variables.length);
  const scores: number[] = [];

  for (let t = 0; t < trials; t++) {
    for (let i = 0; i < variables.length; i++) {
      const x = clampToBounds(sample(variables[i].distribution, streams[i]), variables[i]);
      values[i] = x;
      variableSamples[i][t] = x;
    }
    scoresAt(layout, values, scores);
    let best = -Infinity;
    let winners = 0;
    for (let s = 0; s < S; s++) {
      scoreSamples[s][t] = scores[s];
      if (scores[s] > best + 1e-12) {
        best = scores[s];
        winners = 1;
      } else if (Math.abs(scores[s] - best) <= 1e-12) winners++;
    }
    for (let s = 0; s < S; s++) if (Math.abs(scores[s] - best) <= 1e-12) wins[s] += 1 / winners;
  }

  const costSamples = layout.costIndex.map((i) => (i == null ? null : variableSamples[i]));
  const timeSamples = layout.timeIndex.map((i) => (i == null ? null : variableSamples[i]));

  const scenarios: ScenarioOutcome[] = sim.scenarios.map((s, i) => ({
    scenarioId: s.id,
    slot: s.slot,
    name: s.name,
    score: computeStats(scoreSamples[i]),
    cost: costSamples[i] ? computeStats(costSamples[i]!) : null,
    costCurrency: s.cost.currency,
    time: timeSamples[i] ? computeStats(timeSamples[i]!) : null,
    winProbability: wins[i] / trials,
  }));

  let lo = Infinity;
  let hi = -Infinity;
  for (const sc of scenarios) {
    lo = Math.min(lo, sc.score.min);
    hi = Math.max(hi, sc.score.max);
  }
  const bins = makeBins(Math.max(0, lo), Math.min(100, hi));
  const counts: Record<string, number[]> = {};
  sim.scenarios.forEach((s, i) => (counts[s.id] = histogram(scoreSamples[i], bins)));

  const baselineIdx = sim.scenarios.findIndex((s) => s.id === settings.baselineScenarioId);
  const comparisons: Comparison[] =
    baselineIdx < 0
      ? []
      : sim.scenarios
          .map((s, i) => ({ s, i }))
          .filter(({ i }) => i !== baselineIdx)
          .map(({ s, i }) => {
            const diff = new Float64Array(trials);
            let better = 0;
            for (let t = 0; t < trials; t++) {
              diff[t] = scoreSamples[i][t] - scoreSamples[baselineIdx][t];
              if (diff[t] > 1e-12) better += 1;
              else if (Math.abs(diff[t]) <= 1e-12) better += 0.5;
            }
            const stats = computeStats(diff);
            const dBins = makeBins(stats.min, stats.max, 30);
            const dCounts = histogram(diff, dBins);
            return {
              baselineId: sim.scenarios[baselineIdx].id,
              alternativeId: s.id,
              diff: stats,
              probAlternativeBetter: better / trials,
              histogram: dBins.map((b, k) => ({ ...b, count: dCounts[k] })),
            };
          });

  const ended = typeof performance !== "undefined" ? performance.now() : Date.now();
  return {
    seed: settings.seed,
    trials,
    elapsedMs: ended - started,
    settings: { ...settings, trials },
    layout,
    scenarios,
    comparisons,
    scoreHistogram: { bins, counts },
    variableSamples,
    scoreSamples,
    costSamples,
    timeSamples,
  };
}
