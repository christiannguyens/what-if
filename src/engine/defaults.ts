import type { Criterion, DecisionCategory, DecisionInput } from "../types/domain";
import { uid } from "../lib/id";

export const CATEGORIES: DecisionCategory[] = [
  "Career",
  "Education",
  "Finance",
  "Housing",
  "Business",
  "Personal",
  "Other",
];

/** Default criteria. Every rating is 0–10 where higher is more favorable. */
export function defaultCriteria(): Criterion[] {
  return [
    { id: uid(), name: "Financial impact", description: "Higher = better net financial position over your horizon.", weight: 70 },
    { id: uid(), name: "Time demand", description: "Higher = asks less of your time and energy.", weight: 45 },
    { id: uid(), name: "Risk", description: "Higher = lower downside exposure.", weight: 60 },
    { id: uid(), name: "Fulfillment", description: "Higher = more meaningful and satisfying day to day.", weight: 65 },
    { id: uid(), name: "Growth", description: "Higher = more learning, skills and long-term opportunity.", weight: 55 },
    { id: uid(), name: "Reversibility", description: "Higher = easier to undo or change course later.", weight: 40 },
  ];
}

export function emptyDecisionInput(): DecisionInput {
  return {
    title: "",
    // A neutral default: guessing "Career" mislabels most decisions.
    category: "Other",
    situation: "",
    options: [
      { id: uid(), label: "", description: "" },
      { id: uid(), label: "", description: "" },
    ],
    goals: [""],
    constraints: {
      budget: null,
      currency: "USD",
      timeHorizonMonths: 12,
      hoursPerWeek: null,
      riskTolerance: "medium",
      other: [],
    },
    criteria: defaultCriteria(),
  };
}

export const SCENARIO_LETTERS = ["A", "B", "C"] as const;

export function scenarioLetter(slot: number): string {
  return SCENARIO_LETTERS[slot] ?? String(slot + 1);
}
