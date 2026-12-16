import { describe, expect, it } from "vitest";
import type { Distribution, DistributionOverride, Simulation } from "../../types/domain";
import { Rng, mean, normalInverse, quantile, quantileKnots, sample, sanitizeDistribution, streamSeed, variance } from "./random";
import { runMonteCarlo, computeStats } from "./monteCarlo";
import { analyzeSensitivity, spearman } from "./sensitivity";
import { buildVariables, costKey, ratingKey, weightKey } from "./variables";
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
    ["percentiles", { kind: "quantiles", points: [{ p: 0.025, value: 2 }, { p: 0.1, value: 4 }, { p: 0.5, value: 5 }, { p: 0.9, value: 9 }, { p: 0.975, value: 15 }], min: 0, max: null }],
    ["percentiles clipped at 0", { kind: "quantiles", points: [{ p: 0.1, value: 1 }, { p: 0.5, value: 3 }, { p: 0.9, value: 8 }], min: 0, max: null }],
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

  it("reproduces given percentiles exactly and keeps their skew", () => {
    const dist: Distribution = { kind: "quantiles", points: [{ p: 0.025, value: 2 }, { p: 0.1, value: 4 }, { p: 0.5, value: 5 }, { p: 0.9, value: 9 }, { p: 0.975, value: 15 }], min: 0, max: null };
    for (const q of dist.points) expect(quantile(dist, q.p)).toBeCloseTo(q.value, 12);
    expect(quantile(dist, 0.3)).toBeCloseTo(4.5, 12);
    const x = Array.from(draws(dist, 100_000)).sort((a, b) => a - b);
    const at = (p: number) => x[Math.floor(p * x.length)];
    expect(at(0.1)).toBeCloseTo(4, 1);
    expect(at(0.9)).toBeCloseTo(9, 1);
    // Right-skewed: the upper tail reaches further from the median than the lower one.
    expect(at(0.975) - at(0.5)).toBeGreaterThan(2 * (at(0.5) - at(0.025)));
  });

  it("continues the outer slopes into the tails and holds a tail at its bound", () => {
    // P10 (1) is below the minimum, so it is raised to 2; the lower tail then stops at 2. The upper slope, 2.5 per unit p, carries P90 = 4 to 4.25 at p = 1.
    const k = quantileKnots({ kind: "quantiles", points: [{ p: 0.1, value: 1 }, { p: 0.5, value: 3 }, { p: 0.9, value: 4 }], min: 2, max: null });
    expect(k[0]).toEqual([0, 2]);
    expect(k[k.length - 1][0]).toBe(1);
    expect(k[k.length - 1][1]).toBeCloseTo(4.25, 12);
    expect(quantile({ kind: "quantiles", points: [{ p: 0.1, value: 1 }, { p: 0.5, value: 3 }, { p: 0.9, value: 5 }], min: null, max: null }, 0)).toBeCloseTo(0.5, 12);
    const s = computeStats(draws({ kind: "quantiles", points: [{ p: 0.1, value: 0.5 }, { p: 0.5, value: 3 }, { p: 0.9, value: 4 }], min: 0, max: 4.1 }, 20_000));
    expect(s.min).toBeGreaterThanOrEqual(0);
    expect(s.max).toBeLessThanOrEqual(4.1);
  });

  it("repairs percentile lists that are unsorted, out of order or empty", () => {
    const d: Distribution = { kind: "quantiles", points: [{ p: 0.9, value: 3 }, { p: 0.1, value: 5 }, { p: 1.5, value: 99 }, { p: 0.5, value: Number.NaN }], min: null, max: null };
    expect(quantile(d, 0.5)).toBe(5);
    expect(Number.isFinite(mean(d))).toBe(true);
    expect(sanitizeDistribution(d)).toEqual({ kind: "quantiles", points: [{ p: 0.1, value: 5 }, { p: 0.9, value: 3 }], min: null, max: null });
    expect(sanitizeDistribution({ kind: "quantiles", points: [], min: 0, max: null })).toEqual({ kind: "fixed", value: 0 });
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
    // Raw ρ² values are not rescaled: with independent inputs they sum to about
    // 1 or less, plus sampling noise; the reported total is capped at 1.
    const shares = report.importance.reduce((s, e) => s + e.share, 0);
    expect(shares).toBeLessThan(1.05);
    expect(report.explained).toBeLessThanOrEqual(1);
    // Ratings of the uninvolved scenario cannot affect this gap.
    expect(report.tornado.some((t) => t.variable.scenarioId === sim.scenarios[1].id)).toBe(false);
  });
});

describe("simulation fidelity", () => {
  const base = () => buildSampleSimulations()[0];
  const withOverrides = (sim: Simulation, overrides: Record<string, DistributionOverride>, extra: Partial<NonNullable<Simulation["analysis"]>> = {}): Simulation => ({
    ...sim,
    analysis: { seed: 11, trials: 2000, baselineScenarioId: null, weightUncertaintyPct: 0, overrides, ...extra },
  });

  it("gives each variable its own stream, so editing one input leaves the others' draws unchanged", () => {
    const sim = base();
    const s0 = sim.scenarios[0];
    const c0 = sim.input.criteria[0];
    const before = runMonteCarlo(withOverrides(sim, {}));
    const after = runMonteCarlo(
      withOverrides(sim, { [ratingKey(s0.id, c0.id)]: { distribution: { kind: "normal", mean: 4, sd: 1, min: 0, max: 10 }, source: "user" } }),
    );
    const keys = before.layout.variables.map((v) => v.key);
    let compared = 0;
    keys.forEach((k, i) => {
      if (k === ratingKey(s0.id, c0.id)) return;
      const j = after.layout.variables.findIndex((v) => v.key === k);
      expect(Array.from(after.variableSamples[j])).toEqual(Array.from(before.variableSamples[i]));
      compared++;
    });
    expect(compared).toBeGreaterThan(5);
    // The edited variable itself did change.
    const k = keys.indexOf(ratingKey(s0.id, c0.id));
    expect(Array.from(after.variableSamples[k])).not.toEqual(Array.from(before.variableSamples[k]));
  });

  it("does not let different seeds collide through 32-bit wrap-around", () => {
    expect(streamSeed(0, "x")).not.toBe(streamSeed(2 ** 32, "x"));
    expect(streamSeed(-1, "x")).not.toBe(streamSeed(2 ** 32 - 1, "x"));
    expect(streamSeed(5, "a")).not.toBe(streamSeed(5, "b"));
    expect(streamSeed(5, "a")).toBe(streamSeed(5, "a"));
  });

  it("perturbs a weight near 100 symmetrically", () => {
    const sim = base();
    sim.input.criteria = sim.input.criteria.map((c, i) => ({ ...c, weight: i === 0 ? 100 : c.weight }));
    const r = runMonteCarlo(withOverrides(sim, {}, { weightUncertaintyPct: 30, trials: 20000 }));
    const i = r.layout.variables.findIndex((v) => v.key === weightKey(sim.input.criteria[0].id));
    expect(computeStats(r.variableSamples[i]).mean).toBeCloseTo(100, 0);
    expect(computeStats(r.variableSamples[i]).max).toBeGreaterThan(110);
  });

  it("keeps overrides inside the variable's bounds", () => {
    const sim = base();
    const s0 = sim.scenarios[0];
    const c0 = sim.input.criteria[0];
    const vars = buildVariables(
      withOverrides(sim, {
        [ratingKey(s0.id, c0.id)]: { distribution: { kind: "triangular", min: -4, mode: 12, max: 20 }, source: "user" },
        [costKey(s0.id)]: { distribution: { kind: "normal", mean: 100, sd: 500, min: null, max: null }, source: "user" },
      }),
    );
    expect(vars.find((v) => v.key === ratingKey(s0.id, c0.id))!.distribution).toEqual({ kind: "triangular", min: 0, mode: 10, max: 10 });
    expect(vars.find((v) => v.key === costKey(s0.id))!.distribution).toMatchObject({ kind: "normal", min: 0, max: null });
  });

  it("counts exact ties as half in 'better than baseline', as win probabilities do", () => {
    const sim = base();
    const [a, b] = sim.scenarios;
    // Two identical, fixed scenarios: every trial is a tie.
    const fixed: Record<string, DistributionOverride> = {};
    for (const c of sim.input.criteria) {
      fixed[ratingKey(a.id, c.id)] = { distribution: { kind: "fixed", value: 6 }, source: "user" };
      fixed[ratingKey(b.id, c.id)] = { distribution: { kind: "fixed", value: 6 }, source: "user" };
    }
    sim.input.criteria = sim.input.criteria.map((c) => ({ ...c, kind: "rated" as const }));
    const r = runMonteCarlo(withOverrides(sim, fixed, { baselineScenarioId: a.id }));
    expect(r.comparisons.find((c) => c.alternativeId === b.id)!.probAlternativeBetter).toBe(0.5);
  });
});
