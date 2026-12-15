import { describe, expect, it } from "vitest";
import type { Distribution, DistributionOverride, Simulation } from "../../types/domain";
import { Rng, mean, normalInverse, quantile, sample, variance } from "./random";
import { runMonteCarlo, computeStats } from "./monteCarlo";
import { analyzeSensitivity, spearman } from "./sensitivity";
import { buildVariables, ratingKey } from "./variables";
import { buildSampleSimulations } from "../../data/samples";
import { computeScoreReport } from "../scoring";

function draws(dist: Distribution, n: number, seed = 7): Float64Array {
  const rng = new Rng(seed);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = sample(dist, rng);
  return out;
}

describe("random number generation", () => {
  it("is reproducible for a seed and differs across seeds", () => {
    const a = draws({ kind: "uniform", min: 0, max: 1 }, 10, 42);
    const b = draws({ kind: "uniform", min: 0, max: 1 }, 10, 42);
    const c = draws({ kind: "uniform", min: 0, max: 1 }, 10, 43);
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(Array.from(a)).not.toEqual(Array.from(c));
    expect(a.every((x) => x >= 0 && x < 1)).toBe(true);
  });

  it.each<[string, Distribution]>([
    ["uniform", { kind: "uniform", min: 2, max: 8 }],
    ["triangular", { kind: "triangular", min: 0, mode: 2, max: 10 }],
    ["normal", { kind: "normal", mean: 3, sd: 2, min: null, max: null }],
  ])("matches analytic mean and variance for %s", (_, dist) => {
    const s = computeStats(draws(dist, 200_000));
    expect(s.mean).toBeCloseTo(mean(dist), 1);
    expect(s.sd ** 2 / variance(dist)).toBeGreaterThan(0.97);
    expect(s.sd ** 2 / variance(dist)).toBeLessThan(1.03);
  });

  it("has accurate quantile functions", () => {
    expect(normalInverse(0.975)).toBeCloseTo(1.959964, 5);
    expect(normalInverse(0.5)).toBeCloseTo(0, 10);
    // Triangular(0, 0, 1): F(x) = 1 − (1 − x)², so the median is 1 − √0.5.
    expect(quantile({ kind: "triangular", min: 0, mode: 0, max: 1 }, 0.5)).toBeCloseTo(1 - Math.sqrt(0.5), 10);
    expect(quantile({ kind: "uniform", min: 10, max: 20 }, 0.25)).toBe(12.5);
  });

  it("respects bounds on normal distributions", () => {
    const s = computeStats(draws({ kind: "normal", mean: 5, sd: 10, min: 0, max: 10 }, 5000));
    expect(s.min).toBeGreaterThanOrEqual(0);
    expect(s.max).toBeLessThanOrEqual(10);
  });
});

function fixAll(sim: Simulation): Simulation {
  const overrides: Record<string, DistributionOverride> = {};
  for (const s of sim.scenarios)
    for (const r of s.ratings)
      overrides[ratingKey(s.id, r.criterionId)] = { distribution: { kind: "fixed", value: r.value ?? 5 }, source: "user" };
  return { ...sim, analysis: { seed: 1, trials: 500, baselineScenarioId: null, weightUncertaintyPct: 0, overrides } };
}

describe("Monte Carlo engine", () => {
  const sim = buildSampleSimulations()[0];

  it("reduces to the deterministic weighted score when nothing is uncertain", () => {
    const fixed = fixAll(sim);
    const result = runMonteCarlo(fixed);
    const report = computeScoreReport(fixed.scenarios, fixed.input.criteria);
    for (const sc of result.scenarios) {
      const det = report.scores.find((s) => s.scenarioId === sc.scenarioId)!.total;
      expect(sc.score.sd).toBeCloseTo(0, 10);
      expect(sc.score.p50).toBeCloseTo(det, 10);
    }
    const leader = result.scenarios.find((s) => s.scenarioId === report.leaderId)!;
    expect(leader.winProbability).toBe(1);
  });

  it("is reproducible for the same seed and settings", () => {
    const a = runMonteCarlo(sim, { seed: 99, trials: 2000 });
    const b = runMonteCarlo(sim, { seed: 99, trials: 2000 });
    const c = runMonteCarlo(sim, { seed: 100, trials: 2000 });
    expect(a.scenarios.map((s) => s.score)).toEqual(b.scenarios.map((s) => s.score));
    expect(a.scenarios[0].score.mean).not.toBe(c.scenarios[0].score.mean);
  });

  it("produces consistent percentiles, win probabilities and comparisons", () => {
    const r = runMonteCarlo(sim, { seed: 5, trials: 3000 });
    for (const s of r.scenarios) {
      expect(s.score.p10).toBeLessThanOrEqual(s.score.p50);
      expect(s.score.p50).toBeLessThanOrEqual(s.score.p90);
      expect(s.score.min).toBeGreaterThanOrEqual(0);
      expect(s.score.max).toBeLessThanOrEqual(100);
    }
    expect(r.scenarios.reduce((t, s) => t + s.winProbability, 0)).toBeCloseTo(1, 10);
    expect(r.comparisons).toHaveLength(2);
    const total = r.scoreHistogram.counts[sim.scenarios[0].id].reduce((a, b) => a + b, 0);
    expect(total).toBe(3000);
  });

  it("applies weight uncertainty only when enabled", () => {
    const off = buildVariables(sim, { seed: 1, trials: 100, baselineScenarioId: null, weightUncertaintyPct: 0, overrides: {} });
    const on = buildVariables(sim, { seed: 1, trials: 100, baselineScenarioId: null, weightUncertaintyPct: 20, overrides: {} });
    expect(off.filter((v) => v.kind === "weight").every((v) => v.distribution.kind === "fixed")).toBe(true);
    expect(on.filter((v) => v.kind === "weight").every((v) => v.distribution.kind === "triangular")).toBe(true);
  });
});

describe("sensitivity analysis", () => {
  it("computes Spearman correlation for monotonic and inverse relations", () => {
    expect(spearman([1, 2, 3, 4], [10, 20, 30, 1000])).toBeCloseTo(1, 10);
    expect(spearman([1, 2, 3, 4], [4, 3, 2, 1])).toBeCloseTo(-1, 10);
  });

  it("ranks a single dominant variable first and ignores fixed variables", () => {
    const base = fixAll(buildSampleSimulations()[0]);
    const target = base.scenarios[0];
    const crit = base.input.criteria[4];
    const key = ratingKey(target.id, crit.id);
    const sim: Simulation = {
      ...base,
      analysis: {
        ...base.analysis!,
        trials: 2000,
        overrides: { ...base.analysis!.overrides, [key]: { distribution: { kind: "uniform", min: 0, max: 10 }, source: "user" } },
      },
    };
    const result = runMonteCarlo(sim);
    const report = analyzeSensitivity(result, { kind: "score", scenarioId: target.id });
    expect(report.importance).toHaveLength(1);
    expect(report.importance[0].variable.key).toBe(key);
    expect(report.importance[0].rho).toBeGreaterThan(0.99);
    expect(report.tornado[0].variable.key).toBe(key);
    // Tornado swing = weight share × (P90 − P10) × 10 = share × 8 × 10.
    const totalW = sim.input.criteria.reduce((s, c) => s + c.weight, 0);
    expect(report.tornado[0].swing).toBeCloseTo((crit.weight / totalW) * 80, 6);
    expect(report.explanation.length).toBeGreaterThan(0);
  });

  it("handles a difference target", () => {
    const sim = buildSampleSimulations()[1];
    const result = runMonteCarlo(sim, { seed: 3, trials: 1500, baselineScenarioId: sim.scenarios[0].id });
    const report = analyzeSensitivity(result, { kind: "diff", baselineId: sim.scenarios[0].id, alternativeId: sim.scenarios[2].id });
    expect(report.importance.length).toBeGreaterThan(0);
    const shares = report.importance.reduce((s, e) => s + e.share, 0);
    expect(shares).toBeLessThanOrEqual(1.0000001);
    // Ratings of the uninvolved scenario cannot affect this gap.
    expect(report.tornado.some((t) => t.variable.scenarioId === sim.scenarios[1].id)).toBe(false);
  });
});
