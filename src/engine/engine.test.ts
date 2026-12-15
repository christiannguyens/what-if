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

  it("widens the likely range as confidence falls", () => {
    const high = scoreScenario(scenario(0, [5, 5], "high"), criteria, 100);
    const low = scoreScenario(scenario(0, [5, 5], "low"), criteria, 100);
    expect(high.high - high.low).toBeGreaterThan(0);
    expect(low.high - low.low).toBeGreaterThan(2 * (high.high - high.low));
    // Symmetric ratings give a range centred on the score.
    expect((high.low + high.high) / 2).toBeCloseTo(high.total, 6);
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
    expect(report.verdict.kind).toBe("ranked");
    expect(report.tooCloseToCall).toBe(true);
  });

  it("does not flag a clear lead as too close", () => {
    const report = computeScoreReport([scenario(0, [9, 8]), scenario(1, [4, 5])], criteria);
    expect(report.verdict.kind === "ranked" && report.verdict.probLeaderAhead).toBeGreaterThan(0.99);
    expect(report.tooCloseToCall).toBe(false);
  });

  it("names no leader until every scenario is mostly rated", () => {
    const report = computeScoreReport([scenario(0, [8, null]), scenario(1, [null, null])], criteria);
    expect(report.verdict.kind).toBe("needs_ratings");
    expect(report.leaderId).toBeNull();
    expect(report.sensitivity).toEqual([]);
    if (report.verdict.kind === "needs_ratings") {
      expect(report.verdict.ratedCells).toBe(1);
      expect(report.verdict.totalCells).toBe(4);
      expect(report.verdict.scenariosBelow).toEqual(["s1"]);
    }
  });

  it("agrees with simulation on the probability the leader is ahead", () => {
    const a = scenario(0, [7, 5], "low");
    const b = scenario(1, [6, 7], "medium");
    const report = computeScoreReport([a, b], criteria);
    const p = report.verdict.kind === "ranked" ? report.verdict.probLeaderAhead! : NaN;
    // Brute-force simulation with the same triangular distributions.
    let seed = 42;
    const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const tri = (min: number, mode: number, max: number) => {
      const u = rand();
      const f = (mode - min) / (max - min);
      return u < f ? min + Math.sqrt(u * (max - min) * (mode - min)) : max - Math.sqrt((1 - u) * (max - min) * (max - mode));
    };
    let wins = 0;
    const n = 40000;
    for (let i = 0; i < n; i++) {
      const sa = 0.75 * tri(4, 7, 10) + 0.25 * tri(2, 5, 8);
      const sb = 0.75 * tri(4, 6, 8) + 0.25 * tri(5, 7, 9);
      if (sa > sb) wins++;
    }
    expect(Math.abs(p - wins / n)).toBeLessThan(0.03);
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
    expect(report.sensitivity.length).toBeGreaterThan(0);
    for (const f of report.sensitivity) {
      const changed = criteria.map((c) => (c.id === f.criterionId ? { ...c, weight: f.flipWeight } : c));
      const after = computeScoreReport([a, b], changed);
      expect(after.ranking[0]).toBe(f.challengerId);
      // One step back toward the current weight keeps the current leader.
      const back = f.direction === "increase" ? f.flipWeight - 1 : f.flipWeight + 1;
      const before = computeScoreReport([a, b], criteria.map((c) => (c.id === f.criterionId ? { ...c, weight: back } : c)));
      expect(before.ranking[0]).toBe(report.leaderId);
    }
  });

  it("names the scenario that would actually lead, not just the runner-up", () => {
    const three: Criterion[] = [
      { id: "c1", name: "Money", description: "", weight: 50 },
      { id: "c2", name: "Joy", description: "", weight: 50 },
    ];
    const mk = (slot: number, r: [number, number]) => ({ ...scenario(slot, r), ratings: three.map((c, i) => ({ criterionId: c.id, value: r[i], rationale: "", confidence: "high" as const, source: "user" as const })) });
    // Leader balanced; runner-up slightly behind with mid Joy; third has the best Joy.
    const s = [mk(0, [8, 6]), mk(1, [7, 6.5]), mk(2, [2, 10])];
    const report = computeScoreReport(s, three);
    expect(report.leaderId).toBe("s0");
    const joyUp = report.sensitivity.find((f) => f.criterionId === "c2" && f.direction === "increase")!;
    const after = computeScoreReport(s, three.map((c) => (c.id === "c2" ? { ...c, weight: joyUp.flipWeight } : c)));
    expect(after.ranking[0]).toBe(joyUp.challengerId);
    const flips = findFlipPoints(report.scores, three, "s0");
    expect(flips.map((f) => f.challengerId)).toEqual(report.sensitivity.map((f) => f.challengerId));
  });

  it("derives cost ratings from the estimate and budget", () => {
    const withCost: Criterion[] = [...criteria, { id: "cost", name: "Cost", description: "", weight: 50, kind: "cost" }];
    const cheap = { ...scenario(0, [5, 5]), cost: { low: 0, high: 2000, currency: "USD", basis: "", source: "user" as const } };
    const dear = { ...scenario(1, [5, 5]), cost: { low: 8000, high: 12000, currency: "USD", basis: "", source: "user" as const } };
    const report = computeScoreReport([cheap, dear], withCost, { constraints: { budget: 10000 } });
    const c0 = report.scores[0].contributions.find((c) => c.criterionId === "cost")!;
    const c1 = report.scores[1].contributions.find((c) => c.criterionId === "cost")!;
    expect(c0.rating).toBeCloseTo(9.5, 10); // 1000 of a 10,000 budget
    expect(c1.rating).toBeCloseTo(5, 10);
    expect(c0.derivedFrom).toBe("cost");
    expect(report.leaderId).toBe("s0");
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

  it("does not expect or keep AI ratings for criteria derived from estimates", () => {
    const warnings: string[] = [];
    const withCost = { ...i, criteria: [...criteria, { id: "cost", name: "Cost", description: "", weight: 40, kind: "cost" as const }] };
    const s = normalizeAiScenario(ai, target, withCost, warnings);
    expect(s.ratings.map((r) => r.criterionId)).toEqual(["c1", "c2"]);
    expect(warnings.join(" ")).not.toMatch(/Cost/);
  });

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

describe("verdicts on bundled samples", () => {
  it("ranks every sample and the landing preview, with probabilities that match Monte Carlo", async () => {
    const { buildSampleSimulations, buildPreviewSimulation } = await import("../data/samples");
    const { scoreSimulation } = await import("./scoring");
    const { runMonteCarlo } = await import("./montecarlo/monteCarlo");
    for (const sim of [...buildSampleSimulations(), buildPreviewSimulation()]) {
      const report = scoreSimulation(sim);
      expect(report.verdict.kind, sim.title).toBe("ranked");
      if (report.verdict.kind !== "ranked" || report.verdict.probLeaderAhead == null) continue;
      // Pairwise P(leader > runner-up) from simulation, with priorities held fixed.
      const mc = runMonteCarlo(sim, { trials: 6000, seed: 3, weightUncertaintyPct: 0 });
      const lead = mc.scoreSamples[mc.layout.scenarioIds.indexOf(report.verdict.leaderId)];
      const run = mc.scoreSamples[mc.layout.scenarioIds.indexOf(report.verdict.runnerUpId!)];
      let ahead = 0;
      for (let i = 0; i < lead.length; i++) if (lead[i] > run[i]) ahead++;
      expect(Math.abs(report.verdict.probLeaderAhead - ahead / lead.length), sim.title).toBeLessThan(0.04);
    }
  });
});
