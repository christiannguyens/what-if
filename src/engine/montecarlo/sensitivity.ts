/**
 * Sensitivity analysis on Monte Carlo output.
 *
 * Two complementary methods:
 *  1. Global importance: Spearman rank correlation between each variable's
 *     draws and the outcome across all trials. ρ² approximates the share of
 *     the outcome's variation associated with that variable alone, when
 *     effects are roughly monotonic and variables are independent. The ρ²
 *     values are not rescaled to sum to 100%: what they leave unexplained is
 *     reported too. Correlations within the sampling noise (|ρ| < 2/√n) are
 *     dropped.
 *  2. One-at-a-time (tornado): hold every variable at its median, move one to
 *     its 10th and 90th percentile (within its valid bounds), and record the
 *     change in the outcome.
 */
import { quantile, variance } from "./random";
import { scoresAt, type MonteCarloResult } from "./monteCarlo";
import type { UncertainVariable } from "./variables";

export type SensitivityTarget =
  | { kind: "score"; scenarioId: string }
  | { kind: "diff"; baselineId: string; alternativeId: string };

export interface ImportanceEntry {
  variable: UncertainVariable;
  rho: number;
  /** ρ²: approximate share of the outcome's variation associated with this variable (0–1, not rescaled). */
  share: number;
}

export interface TornadoEntry {
  variable: UncertainVariable;
  base: number;
  /** Outcome when the variable is at its 10th percentile. */
  atLow: number;
  /** Outcome when the variable is at its 90th percentile. */
  atHigh: number;
  lowValue: number;
  highValue: number;
  swing: number;
}

export interface SensitivityReport {
  target: SensitivityTarget;
  importance: ImportanceEntry[];
  tornado: TornadoEntry[];
  base: number;
  /** Σρ² over the listed variables (≈ share of variation they explain together, capped at 1). */
  explained: number;
  /** |ρ| below this is treated as noise. */
  noiseFloor: number;
  explanation: string[];
}

function ranks(values: ArrayLike<number>): Float64Array {
  const n = values.length;
  const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => values[a] - values[b]);
  const r = new Float64Array(n);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && values[idx[j + 1]] === values[idx[i]]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) r[idx[k]] = avg;
    i = j + 1;
  }
  return r;
}

function pearson(a: Float64Array, b: Float64Array): number {
  const n = a.length;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i] - ma;
    const y = b[i] - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  if (da === 0 || db === 0) return 0;
  return num / Math.sqrt(da * db);
}

export function spearman(a: ArrayLike<number>, b: ArrayLike<number>): number {
  return pearson(ranks(a), ranks(b));
}

function outcomeSamples(result: MonteCarloResult, target: SensitivityTarget): Float64Array | null {
  const ids = result.layout.scenarioIds;
  if (target.kind === "score") {
    const i = ids.indexOf(target.scenarioId);
    return i < 0 ? null : result.scoreSamples[i];
  }
  const a = ids.indexOf(target.alternativeId);
  const b = ids.indexOf(target.baselineId);
  if (a < 0 || b < 0) return null;
  const out = new Float64Array(result.trials);
  for (let t = 0; t < result.trials; t++) out[t] = result.scoreSamples[a][t] - result.scoreSamples[b][t];
  return out;
}

function outcomeAt(result: MonteCarloResult, target: SensitivityTarget, values: Float64Array): number {
  const scores = scoresAt(result.layout, values);
  const ids = result.layout.scenarioIds;
  if (target.kind === "score") return scores[ids.indexOf(target.scenarioId)];
  return scores[ids.indexOf(target.alternativeId)] - scores[ids.indexOf(target.baselineId)];
}

/** Variables that can influence score outcomes: weights, ratings, and cost/duration when a criterion is derived from them. */
function scoreVariables(result: MonteCarloResult): Array<{ v: UncertainVariable; i: number }> {
  const derivedKinds = new Set(result.layout.derived.filter((d) => d != null).map((d) => d!.kind));
  return result.layout.variables
    .map((v, i) => ({ v, i }))
    .filter(({ v }) => (v.kind === "rating" || v.kind === "weight" || derivedKinds.has(v.kind as "cost" | "time")) && variance(v.distribution) > 0);
}

function clampToBounds(x: number, v: UncertainVariable): number {
  const lo = v.bounds.min ?? -Infinity;
  const hi = v.bounds.max ?? Infinity;
  return Math.min(hi, Math.max(lo, x));
}

export function analyzeSensitivity(result: MonteCarloResult, target: SensitivityTarget): SensitivityReport {
  const outcome = outcomeSamples(result, target);
  const candidates = scoreVariables(result);

  const importanceRaw =
    outcome == null
      ? []
      : candidates.map(({ v, i }) => ({ variable: v, rho: spearman(result.variableSamples[i], outcome) }));
  const noiseFloor = 2 / Math.sqrt(Math.max(1, result.trials));
  const importance: ImportanceEntry[] = importanceRaw
    .map((e) => ({ ...e, share: e.rho * e.rho }))
    .filter((e) => Math.abs(e.rho) >= noiseFloor)
    .sort((a, b) => b.share - a.share);
  const explained = Math.min(1, importance.reduce((s, e) => s + e.share, 0));

  const medians = Float64Array.from(result.layout.variables.map((v) => clampToBounds(quantile(v.distribution, 0.5), v)));
  const base = outcomeAt(result, target, medians);
  const tornado: TornadoEntry[] = candidates
    .map(({ v, i }) => {
      const lowValue = clampToBounds(quantile(v.distribution, 0.1), v);
      const highValue = clampToBounds(quantile(v.distribution, 0.9), v);
      const vals = Float64Array.from(medians);
      vals[i] = lowValue;
      const atLow = outcomeAt(result, target, vals);
      vals[i] = highValue;
      const atHigh = outcomeAt(result, target, vals);
      return { variable: v, base, atLow, atHigh, lowValue, highValue, swing: Math.abs(atHigh - atLow) };
    })
    .filter((e) => e.swing > 1e-6)
    .sort((a, b) => b.swing - a.swing);

  return { target, importance, tornado, base, explained, noiseFloor, explanation: explain(result, target, importance, tornado, explained) };
}

function explain(
  result: MonteCarloResult,
  target: SensitivityTarget,
  importance: ImportanceEntry[],
  tornado: TornadoEntry[],
  explained: number,
): string[] {
  const lines: string[] = [];
  const name = (id: string) => result.scenarios.find((s) => s.scenarioId === id)?.name ?? "scenario";
  const subject =
    target.kind === "score"
      ? `the score of "${name(target.scenarioId)}"`
      : `the gap between "${name(target.alternativeId)}" and "${name(target.baselineId)}"`;

  if (importance.length === 0 && tornado.length === 0) {
    lines.push(`No uncertain variable affects ${subject}. Every input that feeds it is fixed.`);
    return lines;
  }
  const top = importance[0];
  if (top) {
    const dir = top.rho > 0 ? "rises" : "falls";
    lines.push(
      `${top.variable.label} is the most influential input. ${capitalize(subject)} ${dir} as it increases (rank correlation ${top.rho.toFixed(2)}; on its own it is associated with about ${Math.round(top.share * 100)}% of the variation).`,
    );
    if (importance.length > 1) {
      const topThree = importance.slice(0, 3).reduce((s, e) => s + e.share, 0);
      lines.push(
        `The top ${Math.min(3, importance.length)} inputs are associated with about ${Math.round(Math.min(1, topThree) * 100)}% of the variation; all ${importance.length} listed inputs with about ${Math.round(explained * 100)}%. The rest comes from interactions and inputs too small to measure.`,
      );
    }
  }
  const t = tornado[0];
  if (t) {
    lines.push(
      `Moving ${t.variable.shortLabel} from its 10th to 90th percentile (${t.lowValue.toFixed(1)} → ${t.highValue.toFixed(1)}) changes ${subject} by ${t.swing.toFixed(1)} points while every other input stays at its median.`,
    );
  }
  if (target.kind === "diff") {
    const cmp = result.comparisons.find((c) => c.alternativeId === target.alternativeId && c.baselineId === target.baselineId);
    if (cmp) {
      lines.push(
        `Across ${result.trials.toLocaleString()} trials, "${name(target.alternativeId)}" outscored "${name(target.baselineId)}" in ${Math.round(cmp.probAlternativeBetter * 100)}% of cases. This reflects the uncertainty you specified, not a forecast of real-world odds.`,
      );
    }
  }
  return lines;
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
