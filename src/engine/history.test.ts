import { describe, expect, it } from "vitest";
import { buildSampleSimulations } from "../data/samples";
import { MAX_SNAPSHOTS, restoreSnapshot, takeSnapshot } from "./history";
import { parseStoredSimulation } from "../services/storage/schema";

describe("scenario snapshots", () => {
  it("restores the replaced scenarios, and the restore can itself be undone", () => {
    const sim = buildSampleSimulations()[0];
    const original = sim.scenarios.map((s) => s.name);
    const changed = { ...takeSnapshot(sim, "Before Regenerate all", "snap-1"), scenarios: sim.scenarios.map((s) => ({ ...s, name: `New ${s.name}` })) };
    expect(changed.history).toHaveLength(1);

    const restored = restoreSnapshot(changed, "snap-1");
    expect(restored.scenarios.map((s) => s.name)).toEqual(original);
    expect(restored.history?.map((h) => h.reason)).toEqual(["Before restoring an earlier version"]);

    const back = restoreSnapshot(restored, restored.history![0].id);
    expect(back.scenarios.map((s) => s.name)).toEqual(original.map((n) => `New ${n}`));
  });

  it("keeps at most a few snapshots, newest first, and they survive storage validation", () => {
    let sim = buildSampleSimulations()[0];
    for (let i = 0; i < MAX_SNAPSHOTS + 2; i++) sim = takeSnapshot(sim, `step ${i}`);
    expect(sim.history).toHaveLength(MAX_SNAPSHOTS);
    expect(sim.history![0].reason).toBe(`step ${MAX_SNAPSHOTS + 1}`);
    expect(parseStoredSimulation(JSON.parse(JSON.stringify(sim))).status).toBe("ok");
  });

  it("does nothing for an unknown snapshot", () => {
    const sim = buildSampleSimulations()[0];
    expect(restoreSnapshot(sim, "missing")).toBe(sim);
  });
});
