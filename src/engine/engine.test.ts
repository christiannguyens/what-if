import { describe, expect, it } from "vitest";
import type { Criterion, DecisionInput, Scenario } from "../types/domain";
import { computeScoreReport, findFlipPoints, scoreScenario } from "./scoring";
import { planTargets } from "./targets";
import { generateTemplateScenarios } from "./templateGenerator";
import { normalizeAiScenario } from "./normalize";
import { emptyDecisionInput } from "./defaults";
import type { AiScenario } from "../../supabase/functions/_shared/contract";

const criteria: Criterion[] = [
  { id: "c1", name: "Money", description: "", weight: 75 },
  { id: "c2", name: "Joy", description: "", weight: 25 },
];

function scenario(slot: number, ratings: Array<number | null>, confidence: "low" | "medium" | "high" = "high"): Scenario {
  return {
    id: `s${slot}`,
    slot,
    optionId: null,
    name: `S${slot}`,
    summary: "",
    description: "",
    benefits: [],
    drawbacks: [],
    cost: { low: null, high: null, currency: "USD", basis: "", source: "user" },
    time: { low: null, high: null, hoursPerWeek: null, basis: "", source: "user" },
    assumptions: [],
    risks: [],
    ratings: criteria.map((c, i) => ({ criterionId: c.id, value: ratings[i], rationale: "", confidence, source: "user" })),
    milestones: [],
    assessment: "",
    missingInformation: [],
    origin: "user",
    userEdited: true,
    generatedAt: new Date().toISOString(),
  };
}

describe("weighted scoring", () => {
  it("computes the weighted sum on a 0–100 scale", () => {
    // 0.75 × 8 × 10 + 0.25 × 4 × 10 = 60 + 10 = 70
    const s = scoreScenario(scenario(0, [8, 4]), criteria, 100);
    expect(s.total).toBeCloseTo(70, 10);
    expect(s.contributions[0].points).toBeCloseTo(60, 10);
    expect(s.coverage).toBe(1);
  });

  it("widens the band by confidence", () => {
    const high = scoreScenario(scenario(0, [5, 5], "high"), criteria, 100);
    const low = scoreScenario(scenario(0, [5, 5], "low"), criteria, 100);
    expect(high.high - high.low).toBeCloseTo(20, 10); // ±1 → 2 × 10
    expect(low.high - low.low).toBeCloseTo(60, 10); // ±3 → 6 × 10
  });

  it("scores missing ratings at the midpoint with maximum uncertainty and reports coverage", () => {
    const s = scoreScenario(scenario(0, [null, 10]), criteria, 100);
    expect(s.contributions[0].imputed).toBe(true);
    expect(s.total).toBeCloseTo(0.75 * 50 + 0.25 * 100, 10);
    expect(s.coverage).toBeCloseTo(0.25, 10);
    expect(s.contributions[0].pointsLow).toBe(0);
    expect(s.contributions[0].pointsHigh).toBeCloseTo(75, 10);
  });

  it("ranks scenarios and flags too-close-to-call", () => {
    const report = computeScoreReport([scenario(0, [8, 4]), scenario(1, [7, 6]), scenario(2, [2, 2])], criteria);
    // s0 = 70, s1 = 52.5 + 15 = 67.5, s2 = 20
    expect(report.ranking).toEqual(["s0", "s1", "s2"]);
    expect(report.margin).toBeCloseTo(2.5, 10);
    expect(report.tooCloseToCall).toBe(true);
  });

  it("handles all-zero weights without NaN", () => {
    const zero = criteria.map((c) => ({ ...c, weight: 0 }));
    const report = computeScoreReport([scenario(0, [8, 4]), scenario(1, [7, 6])], zero);
    expect(report.scores.every((s) => s.total === 0)).toBe(true);
    expect(report.warnings.join(" ")).toMatch(/zero importance/);
  });

  it("finds weight thresholds that flip the leader, verified by recomputation", () => {
    const a = scenario(0, [8, 4]);
    const b = scenario(1, [7, 6]);
    const report = computeScoreReport([a, b], criteria);
    const leader = report.scores.find((s) => s.scenarioId === report.leaderId)!;
    const runner = report.scores.find((s) => s.scenarioId === report.runnerUpId)!;
    const flips = findFlipPoints(leader, runner, criteria);
    expect(flips.length).toBeGreaterThan(0);
    for (const f of flips) {
      const nudged = f.direction === "increase" ? f.thresholdWeight + 1 : f.thresholdWeight - 1;
      const changed = criteria.map((c) => (c.id === f.criterionId ? { ...c, weight: nudged } : c));
      const after = computeScoreReport([a, b], changed);
      expect(after.leaderId).toBe(runner.scenarioId);
    }
  });

  it("produces pairwise advantages in both directions", () => {
    const report = computeScoreReport([scenario(0, [8, 4]), scenario(1, [7, 6])], criteria);
    const t = report.tradeoffs[0];
    expect(t.aAdvantages.map((e) => e.criterionId)).toEqual(["c1"]);
    expect(t.bAdvantages.map((e) => e.criterionId)).toEqual(["c2"]);
  });
});

describe("template generator", () => {
  function input(options: string[]): DecisionInput {
    const base = emptyDecisionInput();
    return {
      ...base,
      title: "Test",
      options: options.map((label, i) => ({ id: `o${i}`, label, description: "" })),
      goals: ["Be happier"],
    };
  }

  it.each([[[]], [["Only"]], [["A", "B"]], [["A", "B", "C"]]])("always produces three scenarios (options: %j)", (opts) => {
    const i = input(opts as string[]);
    const scenarios = generateTemplateScenarios(planTargets(i), i);
    expect(scenarios).toHaveLength(3);
    expect(scenarios.map((s) => s.slot)).toEqual([0, 1, 2]);
    expect(new Set(scenarios.map((s) => s.name)).size).toBe(3);
  });

  it("never invents ratings for user-defined options", () => {
    const i = input(["Move abroad", "Stay"]);
    const scenarios = generateTemplateScenarios(planTargets(i), i);
    const userOption = scenarios[0];
    expect(userOption.ratings.every((r) => r.value === null)).toBe(true);
    expect(userOption.origin).toBe("template");
  });

  it("labels every list item as template output", () => {
    const i = input(["A"]);
    const scenarios = generateTemplateScenarios(planTargets(i), i);
    for (const s of scenarios) {
      expect(s.benefits.every((b) => b.source === "template")).toBe(true);
      expect(s.risks.every((r) => r.source === "template")).toBe(true);
    }
  });
});

describe("AI normalizer", () => {
  const i: DecisionInput = { ...emptyDecisionInput(), title: "X", criteria };
  const target = { slot: 1, optionId: null, optionLabel: null, archetype: "commit" as const, name: "Go", userAssumptions: ["I keep my savings"] };
  const ai: AiScenario = {
    name: "Go big",
    optionLabel: null,
    summary: " s ",
    description: "d",
    benefits: ["b", "  "],
    drawbacks: ["x"],
    cost: { low: 9000, high: 1000, currency: "USD", basis: "guess" },
    time: { durationMonthsLow: -2, durationMonthsHigh: 6, hoursPerWeek: 10, basis: "guess" },
    assumptions: [{ text: "Market holds", confidence: "low" }],
    risks: [],
    ratings: [
      { criterionId: "c1", value: 14, rationale: "r", confidence: "medium" },
      { criterionId: "unknown", value: 3, rationale: "r", confidence: "medium" },
    ],
    milestones: [{ label: "m", startMonth: 5, endMonth: 2 }],
    assessment: "a",
    missingInformation: [],
  };

  it("repairs semantic problems and reports them", () => {
    const warnings: string[] = [];
    const s = normalizeAiScenario(ai, target, i, warnings);
    expect(s.ratings.find((r) => r.criterionId === "c1")?.value).toBe(10);
    expect(s.ratings.find((r) => r.criterionId === "c2")?.value).toBeNull();
    expect(s.ratings).toHaveLength(2);
    expect(s.cost.low).toBe(1000);
    expect(s.cost.high).toBe(9000);
    expect(s.time.low).toBeNull();
    expect(s.milestones[0].endMonth).toBeGreaterThanOrEqual(s.milestones[0].startMonth);
    expect(s.benefits).toHaveLength(1);
    expect(warnings.length).toBeGreaterThanOrEqual(2);
  });

  it("keeps user assumptions verbatim with user provenance", () => {
    const s = normalizeAiScenario(ai, target, i, []);
    const kept = s.assumptions.find((a) => a.text === "I keep my savings");
    expect(kept?.source).toBe("user");
    expect(s.assumptions.find((a) => a.text === "Market holds")?.source).toBe("ai");
  });
});
