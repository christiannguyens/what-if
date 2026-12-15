import { describe, expect, it } from "vitest";
import { buildSampleSimulations } from "../../data/samples";
import { propagateOptionEdits } from "./InputsTab";

describe("option edits reach the scenarios", () => {
  it("renames scenarios still named after their option, and unlinks removed options without deleting", () => {
    const sim = buildSampleSimulations()[0];
    const [o1, o2] = sim.input.options;
    const scenarios = sim.scenarios.map((s, i) => (i === 0 ? { ...s, optionId: o1.id, name: o1.label } : i === 1 ? { ...s, optionId: o2.id, name: "My own name" } : s));
    const third = scenarios[2];
    const after = {
      ...sim.input,
      options: sim.input.options
        .filter((o) => o.id !== third.optionId)
        .map((o) => (o.id === o1.id ? { ...o, label: "Renamed one" } : o.id === o2.id ? { ...o, label: "Renamed two" } : o)),
    };
    const { scenarios: out, notes } = propagateOptionEdits(sim.input, after, scenarios);
    expect(out[0].name).toBe("Renamed one");
    expect(out[1].name).toBe("My own name");
    expect(out).toHaveLength(3);
    if (third.optionId) {
      expect(out[2].optionId).toBeNull();
      expect(notes.join(" ")).toMatch(/no longer match/);
    }
    expect(notes.join(" ")).toMatch(/Renamed 1 scenario/);
    expect(notes.join(" ")).toMatch(/keep them/);
  });
});
