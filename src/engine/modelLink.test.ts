import { describe, expect, it } from "vitest";
import { buildSampleSimulations } from "../data/samples";
import { applyModelEstimate, applyModelRating, defaultModelConfidence, linkableCriteria, modelQuantilePoints, probabilityToRating } from "./modelLink";
import { buildVariables, costKey, ratingKey, timeKey } from "./montecarlo/variables";
import { scoreSimulation } from "./scoring";
import { parseStoredSimulation } from "../services/storage/schema";

const sample = () => buildSampleSimulations()[0];

describe("probabilityToRating", () => {
  it("maps a good outcome to 10·p and a bad one to 10·(1 − p), rounded to 0.1", () => {
    expect(probabilityToRating(0.734, true)).toBe(7.3);
    expect(probabilityToRating(0.734, false)).toBe(2.7);
    expect(probabilityToRating(0, true)).toBe(0);
    expect(probabilityToRating(1, true)).toBe(10);
  });
  it("clamps nonsense probabilities", () => {
    expect(probabilityToRating(1.4, true)).toBe(10);
    expect(probabilityToRating(-0.2, true)).toBe(0);
    expect(probabilityToRating(Number.NaN, true)).toBe(0);
  });
});

describe("defaultModelConfidence", () => {
  it("is medium only for a model that beat its baseline on real data, never high", () => {
    expect(defaultModelConfidence("better", "real")).toBe("medium");
    expect(defaultModelConfidence("better", "synthetic")).toBe("low");
    expect(defaultModelConfidence("inconclusive", "real")).toBe("low");
    expect(defaultModelConfidence("worse", "real")).toBe("low");
  });
});

describe("applyModelRating", () => {
  it("sets a labeled rating that scoring and Monte Carlo use, keeping the old value in the rationale", () => {
    const sim = sample();
    const scenario = sim.scenarios[1];
    const criterion = linkableCriteria(sim)[0];
    const before = scenario.ratings.find((r) => r.criterionId === criterion.id);
    const { sim: next, rating, previous } = applyModelRating(sim, {
      scenarioId: scenario.id,
      criterionId: criterion.id,
      probability: 0.82,
      className: "success",
      favorable: true,
      confidence: "medium",
      modelLabel: "Churn v2, beats its baseline, trained on real data",
      warnings: ["Unseen category 'X' for region."],
    });
    expect(rating).toBe(8.2);
    expect(previous).toEqual(before);

    const r = next.scenarios[1].ratings.find((x) => x.criterionId === criterion.id)!;
    expect(r).toMatchObject({ value: 8.2, confidence: "medium", source: "model" });
    expect(r.rationale).toContain("P(success) = 82%");
    expect(r.rationale).toContain("Churn v2");
    expect(r.rationale).toContain("Unseen category");
    if (before?.value != null) expect(r.rationale).toContain(`Previous rating: ${before.value}`);
    expect(next.scenarios[1].userEdited).toBe(true);
    // Other scenarios untouched.
    expect(next.scenarios[0]).toBe(sim.scenarios[0]);

    const score = scoreSimulation(next).scores.find((s) => s.scenarioId === scenario.id)!;
    expect(score.contributions.find((c) => c.criterionId === criterion.id)!.rating).toBe(8.2);
    const v = buildVariables(next).find((x) => x.key === ratingKey(scenario.id, criterion.id))!;
    expect(v.defaultDistribution).toMatchObject({ kind: "triangular", mode: 8.2, max: 10 });
    expect(v.defaultDistribution.kind === "triangular" && v.defaultDistribution.min).toBeCloseTo(6.2, 9);
    expect(parseStoredSimulation(JSON.parse(JSON.stringify(next))).status).toBe("ok");
  });

  it("uses 10·(1 − p) for a bad outcome and removes a Monte Carlo override that would hide it", () => {
    const base = sample();
    const scenario = base.scenarios[0];
    const criterion = linkableCriteria(base)[0];
    const key = ratingKey(scenario.id, criterion.id);
    const sim = { ...base, analysis: { ...base.analysis!, overrides: { [key]: { distribution: { kind: "fixed" as const, value: 3 }, source: "user" as const } } } };
    const out = applyModelRating(sim, { scenarioId: scenario.id, criterionId: criterion.id, probability: 0.3, className: "churned", favorable: false, confidence: "low", modelLabel: "m" });
    expect(out.rating).toBe(7);
    expect(out.removedOverride).toBe(true);
    expect(out.sim.analysis!.overrides[key]).toBeUndefined();
    expect(out.sim.scenarios[0].ratings.find((r) => r.criterionId === criterion.id)!.rationale).toContain("10 × (1 − p)");
  });

  it("refuses calculated criteria and unknown scenarios", () => {
    const sim = sample();
    const withCost = { ...sim, input: { ...sim.input, criteria: [...sim.input.criteria, { id: "c-cost", name: "Cost", description: "", weight: 50, kind: "cost" as const }] } };
    const link = { scenarioId: sim.scenarios[0].id, criterionId: "c-cost", probability: 0.5, className: "1", favorable: true, confidence: "low" as const, modelLabel: "m" };
    expect(() => applyModelRating(withCost, link)).toThrow(/rated criterion/);
    expect(linkableCriteria(withCost).some((c) => c.id === "c-cost")).toBe(false);
    expect(() => applyModelRating(sim, { ...link, criterionId: sim.input.criteria[0].id, scenarioId: "nope" })).toThrow(/no longer exists/);
  });
});

describe("applyModelEstimate", () => {
  it("sets the range and an unrounded percentile override for cost or duration", () => {
    const sim = sample();
    const id = sim.scenarios[2].id;
    const points = [{ p: 0.1, value: 7.4987 }, { p: 0.5, value: 7.5 }, { p: 0.9, value: 7.5012 }];
    const next = applyModelEstimate(sim, { scenarioId: id, field: "time", points, low: 5.123, high: -1, basis: "Model forecast for 2027-03 7.5 months (x).", note: "x" });
    const s = next.scenarios[2];
    expect(s.time).toMatchObject({ low: 5.12, high: 0, source: "model", basis: "Model forecast for 2027-03 7.5 months (x)." });
    expect(next.analysis!.overrides[timeKey(id)]).toEqual({ distribution: { kind: "quantiles", points, min: 0, max: null }, source: "model", note: "x" });
    expect(next.analysis!.overrides[costKey(id)]).toBeUndefined();
    expect(parseStoredSimulation(JSON.parse(JSON.stringify(next))).status).toBe("ok");
  });
});

describe("modelQuantilePoints", () => {
  it("maps the intervals to P2.5 / P10 / P50 / P90 / P97.5 in the scenario's unit", () => {
    expect(modelQuantilePoints({ value: 10, lower80: 8, upper80: 13, lower95: 6, upper95: 17 }, 2)).toEqual([
      { p: 0.025, value: 12 },
      { p: 0.1, value: 16 },
      { p: 0.5, value: 20 },
      { p: 0.9, value: 26 },
      { p: 0.975, value: 34 },
    ]);
  });
  it("uses only the 80% interval when there is no 95% one, and keeps the order if intervals do not nest", () => {
    expect(modelQuantilePoints({ value: 5, lower80: 6, upper80: 9, lower95: null, upper95: null })).toEqual([
      { p: 0.1, value: 6 },
      { p: 0.5, value: 6 },
      { p: 0.9, value: 9 },
    ]);
  });
});
