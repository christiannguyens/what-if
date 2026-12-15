import type { DecisionInput, Scenario } from "../types/domain";
import { SCENARIO_COUNT } from "../types/domain";

export type Archetype = "option" | "status_quo" | "phased" | "hybrid" | "commit";

export interface ScenarioTarget {
  slot: number;
  optionId: string | null;
  optionLabel: string | null;
  archetype: Archetype;
  /** Suggested name for non-option slots. */
  name: string | null;
  userAssumptions: string[];
}

const ARCHETYPE_NAMES: Record<Exclude<Archetype, "option">, string> = {
  status_quo: "Stay the course",
  phased: "Phased, test-first path",
  hybrid: "Hybrid of both options",
  commit: "Commit fully",
};

/**
 * Decide what each of the three scenario slots represents.
 * User options fill slots first; remaining slots get distinct archetypes.
 */
export function planTargets(input: DecisionInput): ScenarioTarget[] {
  const options = input.options.filter((o) => o.label.trim()).slice(0, SCENARIO_COUNT);
  const fillers: Array<Exclude<Archetype, "option">> =
    options.length === 0
      ? ["commit", "status_quo", "phased"]
      : options.length === 1
        ? ["status_quo", "phased"]
        : ["hybrid"];

  const targets: ScenarioTarget[] = options.map((o, i) => ({
    slot: i,
    optionId: o.id,
    optionLabel: o.label.trim(),
    archetype: "option",
    name: o.label.trim(),
    userAssumptions: [],
  }));
  for (const archetype of fillers) {
    if (targets.length >= SCENARIO_COUNT) break;
    targets.push({
      slot: targets.length,
      optionId: null,
      optionLabel: null,
      archetype,
      name: ARCHETYPE_NAMES[archetype],
      userAssumptions: [],
    });
  }
  return targets;
}

/** Target for regenerating an existing scenario, preserving user assumptions. */
export function targetFromScenario(scenario: Scenario, input: DecisionInput): ScenarioTarget {
  const option = scenario.optionId ? input.options.find((o) => o.id === scenario.optionId) : undefined;
  const userAssumptions = scenario.assumptions
    .filter((a) => a.source === "user" || a.source === "verified")
    .map((a) => a.text);
  return {
    slot: scenario.slot,
    optionId: option?.id ?? null,
    optionLabel: option?.label ?? null,
    archetype: option ? "option" : guessArchetype(scenario.name),
    name: scenario.name,
    userAssumptions,
  };
}

function guessArchetype(name: string): Archetype {
  const n = name.toLowerCase();
  if (/stay|status|current|keep/.test(n)) return "status_quo";
  if (/phase|test|pilot|gradual|staged/.test(n)) return "phased";
  if (/hybrid|both|mix|combin/.test(n)) return "hybrid";
  return "commit";
}
