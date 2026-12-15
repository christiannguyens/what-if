/**
 * Undo for operations that replace scenarios (Regenerate all, regenerate one).
 * Before the change, the current scenarios, generation notes and Monte Carlo
 * settings are kept as a snapshot on the simulation itself, so they survive a
 * reload. Restoring swaps: the state being replaced becomes a snapshot too,
 * so a restore can itself be undone.
 */
import type { ScenarioSnapshot, Simulation } from "../types/domain";
import { nowIso, uid } from "../lib/id";

/** Kept small: each snapshot holds full scenarios, and browser storage is limited. */
export const MAX_SNAPSHOTS = 3;

export function takeSnapshot(sim: Simulation, reason: string, id: string = uid()): Simulation {
  const snap: ScenarioSnapshot = {
    id,
    takenAt: nowIso(),
    reason,
    scenarios: structuredClone(sim.scenarios),
    generation: sim.generation ? structuredClone(sim.generation) : null,
    ...(sim.analysis ? { analysis: structuredClone(sim.analysis) } : {}),
  };
  return { ...sim, history: [snap, ...(sim.history ?? [])].slice(0, MAX_SNAPSHOTS) };
}

/** Restores a snapshot. Returns the simulation unchanged if the snapshot is gone. */
export function restoreSnapshot(sim: Simulation, snapshotId: string): Simulation {
  const snap = sim.history?.find((h) => h.id === snapshotId);
  if (!snap) return sim;
  const rest = { ...sim, history: (sim.history ?? []).filter((h) => h.id !== snapshotId) };
  const saved = takeSnapshot(rest, "Before restoring an earlier version");
  return {
    ...saved,
    scenarios: structuredClone(snap.scenarios),
    generation: snap.generation,
    analysis: snap.analysis,
  };
}
