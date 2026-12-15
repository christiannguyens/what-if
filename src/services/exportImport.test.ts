import { describe, expect, it } from "vitest";
import { buildSampleSimulations } from "../data/samples";
import { scoreSimulation } from "../engine/scoring";
import { exportJson, parseImport, scoresCsv } from "./exportImport";

describe("export and import", () => {
  it("round-trips simulations without storage bookkeeping", () => {
    const sims = buildSampleSimulations().map((s) => ({ ...s, revision: 4 }));
    const { simulations, skipped } = parseImport(exportJson(sims));
    expect(skipped).toEqual([]);
    expect(simulations.map((s) => s.id)).toEqual(sims.map((s) => s.id));
    expect(simulations[0].revision).toBeUndefined();
    expect(simulations[0].scenarios).toEqual(sims[0].scenarios);
  });

  it("never overwrites: a clashing id gets a new one", () => {
    const [a] = buildSampleSimulations();
    const { simulations } = parseImport(exportJson([a]), [a.id]);
    expect(simulations[0].id).not.toBe(a.id);
    expect(simulations[0].title).toBe(`${a.title} (imported)`);
  });

  it("accepts a bare simulation or array, and explains what it skips", () => {
    const [a, b] = buildSampleSimulations();
    expect(parseImport(JSON.stringify(a)).simulations).toHaveLength(1);
    const res = parseImport(JSON.stringify([a, { ...b, schemaVersion: 7 }, { id: "x" }]));
    expect(res.simulations).toHaveLength(1);
    expect(res.skipped).toHaveLength(2);
    expect(res.skipped[0]).toMatch(/newer version/);
    expect(parseImport("not json").skipped[0]).toMatch(/not valid JSON/);
    expect(parseImport(JSON.stringify({ format: "whatif.simulations", simulations: [] })).skipped[0]).toMatch(/no simulations/);
  });

  it("writes a CSV that spreadsheets read safely", () => {
    const sim = buildSampleSimulations()[0];
    sim.input.criteria[0] = { ...sim.input.criteria[0], name: '=HYPERLINK("x"), with "quotes"' };
    const csv = scoresCsv(sim, scoreSimulation(sim));
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toMatch(/^Criterion,Importance \(0-100\),Share of importance,/);
    expect(lines[1].startsWith(`"'=HYPERLINK(""x""), with ""quotes"""`)).toBe(true);
    expect(csv).toMatch(/Weighted score \(0-100\)/);
    expect(csv).toMatch(/Not a prediction/);
  });
});
