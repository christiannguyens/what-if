import { describe, expect, it } from "vitest";
import { regenerateScenario, generateAllScenarios, GenerationCancelledError } from "./scenarioService";
import { buildSampleSimulations } from "../../data/samples";
import type { Simulation } from "../../types/domain";

function withUserAssumption(sim: Simulation, text: string): Simulation {
  const [first, ...rest] = sim.scenarios;
  return {
    ...sim,
    scenarios: [{ ...first, assumptions: [...first.assumptions, { id: "u1", text, confidence: "medium", source: "user" }] }, ...rest],
  };
}

describe("regeneration keeps user assumptions", () => {
  it("regenerateScenario with the template engine keeps them verbatim", async () => {
    const sim = withUserAssumption(buildSampleSimulations()[0], "The landlord accepts a 12-month lease");
    const { scenario, engine } = await regenerateScenario(sim, sim.scenarios[0].id, { useAi: false });
    expect(engine).toBe("template");
    expect(scenario.id).toBe(sim.scenarios[0].id);
    const kept = scenario.assumptions.find((a) => a.text === "The landlord accepts a 12-month lease");
    expect(kept?.source).toBe("user");
  });

  it("generateAllScenarios with existing scenarios keeps them too", async () => {
    const sim = withUserAssumption(buildSampleSimulations()[0], "Partner can relocate in spring");
    const outcome = await generateAllScenarios(sim.input, { useAi: false }, sim.scenarios);
    expect(outcome.scenarios.flatMap((s) => s.assumptions.map((a) => a.text))).toContain("Partner can relocate in spring");
  });
});

describe("cancellation", () => {
  it("rejects instead of falling back to the template when cancelled", async () => {
    const sim = buildSampleSimulations()[0];
    const controller = new AbortController();
    controller.abort();
    await expect(generateAllScenarios(sim.input, { useAi: false, signal: controller.signal })).rejects.toBeInstanceOf(GenerationCancelledError);
    await expect(regenerateScenario(sim, sim.scenarios[0].id, { useAi: false, signal: controller.signal })).rejects.toBeInstanceOf(
      GenerationCancelledError,
    );
  });
});
