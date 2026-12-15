/**
 * Sensitivity analysis on Monte Carlo output.
 *
 * Two complementary methods:
 *  1. Global importance: Spearman rank correlation between each variable's
 *     draws and the outcome across all trials. ρ² (normalized) approximates
 *     the share of outcome variation associated with that variable when
 *     effects are roughly monotonic and variables are independent.
 *  2. One-at-a-time (tornado): hold every variable at its median, move one to
 *     its 10th and 90th percentile, and record the change in the outcome.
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
  /** Normalized ρ² share, 0–1. */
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

/** Variables that can influence score outcomes (cost/duration are reported separately). */
function scoreVariables(result: MonteCarloResult): Array<{ v: UncertainVariable; i: number }> {
  return result.layout.variables
    .map((v, i) => ({ v, i }))
    .filter(({ v }) => (v.kind === "rating" || v.kind === "weight") && variance(v.distribution) > 0);
}

export function analyzeSensitivity(result: MonteCarloResult, target: SensitivityTarget): SensitivityReport {
  const outcome = outcomeSamples(result, target);
  const candidates = scoreVariables(result);

  const importanceRaw =
    outcome == null
      ? []
      : candidates.map(({ v, i }) => ({ variable: v, rho: spearman(result.variableSamples[i], outcome) }));
  const totalSq = importanceRaw.reduce((s, e) => s + e.rho * e.rho, 0);
  const importance: ImportanceEntry[] = importanceRaw
    .map((e) => ({ ...e, share: totalSq > 0 ? (e.rho * e.rho) / totalSq : 0 }))
    .filter((e) => Math.abs(e.rho) >= 0.02)
    .sort((a, b) => b.share - a.share);

  const medians = Float64Array.from(result.layout.variables.map((v) => quantile(v.distribution, 0.5)));
  const base = outcomeAt(result, target, medians);
  const tornado: TornadoEntry[] = candidates
    .map(({ v, i }) => {
      const lowValue = quantile(v.distribution, 0.1);
      const highValue = quantile(v.distribution, 0.9);
      const vals = Float64Array.from(medians);
      vals[i] = lowValue;
      const atLow = outcomeAt(result, target, vals);
      vals[i] = highValue;
      const atHigh = outcomeAt(result, target, vals);
      return { variable: v, base, atLow, atHigh, lowValue, highValue, swing: Math.abs(atHigh - atLow) };
    })
    .filter((e) => e.swing > 1e-6)
    .sort((a, b) => b.swing - a.swing);

  return { target, importance, tornado, base, explanation: explain(result, target, importance, tornado) };
}

function explain(
  result: MonteCarloResult,
  target: SensitivityTarget,
  importance: ImportanceEntry[],
  tornado: TornadoEntry[],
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
      `${top.variable.label} is the most influential input. ${capitalize(subject)} ${dir} as it increases (rank correlation ${top.rho.toFixed(2)}, about ${Math.round(top.share * 100)}% of explained variation).`,
    );
    const topThree = importance.slice(0, 3).reduce((s, e) => s + e.share, 0);
    if (importance.length > 3) {
      lines.push(`The top three inputs account for about ${Math.round(topThree * 100)}% of the explained variation; the remaining ${importance.length - 3} have smaller effects.`);
    }
  }
  const t = tornado[0];
  if (t) {
    lines.push(
      `Moving ${t.variable.shortLabel} from its 10th to 90th percentile (${t.lowValue.toFixed(1)} → ${t.highValue.toFixed(1)}) changes ${subject} by ${t.swing.toFixed(1)} points while everything else stays at its median.`,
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
