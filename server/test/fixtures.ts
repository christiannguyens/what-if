import type { AiGenerationResult, GenerationRequest } from "../../supabase/functions/_shared/contract.ts";

export function request(mode: "all" | "single" = "single"): GenerationRequest {
  const target = { name: null, optionLabel: "Move to Denver", userAssumptions: [] };
  return {
    mode,
    decision: {
      title: "Should I move?",
      category: "Life",
      situation: "Considering a move for work.",
      options: [{ label: "Move to Denver", description: "" }],
      goals: [],
      constraints: { budget: null, currency: "USD", timeHorizonMonths: 12, hoursPerWeek: null, riskTolerance: "medium", other: [] },
      criteria: [{ id: "c1", name: "Cost", description: "", weight: 50 }],
    },
    targets: mode === "all" ? [target, target, target] : [target],
    otherScenarios: [],
  };
}

export function result(count = 1): AiGenerationResult {
  const scenario = {
    name: "Move",
    optionLabel: "Move to Denver",
    summary: "s",
    description: "d",
    benefits: ["b"],
    drawbacks: ["d"],
    cost: { low: 1000, high: 3000, currency: "USD", basis: "estimate" },
    time: { durationMonthsLow: 1, durationMonthsHigh: 3, hoursPerWeek: null, basis: "estimate" },
    assumptions: [{ text: "a", confidence: "medium" as const }],
    risks: [{ text: "r", likelihood: "low" as const, impact: "medium" as const, mitigation: "m" }],
    ratings: [{ criterionId: "c1", value: 6, rationale: "r", confidence: "medium" as const }],
    milestones: [{ label: "m", startMonth: 0, endMonth: 1 }],
    assessment: "a",
    missingInformation: [],
  };
  return { scenarios: Array.from({ length: count }, () => scenario), caveats: [], missingInformation: [] };
}
