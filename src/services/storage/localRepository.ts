import type { Simulation } from "../../types/domain";
import { parseStoredSimulation } from "./schema";
import {
  ConflictError,
  conflictMessage,
  NO_ISSUES,
  StorageError,
  type SaveMode,
  type SimulationRepository,
  type StorageIssues,
} from "./repository";

export const LOCAL_SIMULATIONS_KEY = "whatif.simulations.v1";
export const QUARANTINE_KEY = "whatif.quarantine.v1";

export interface QuarantinedEntry {
  quarantinedAt: string;
  id: string | null;
  reason: string;
  /** The entry exactly as it was stored (or the raw text when it was not JSON). */
  data: unknown;
}

interface Snapshot {
  sims: Simulation[];
  /** Entries kept byte-for-byte but not shown (newer schema, or invalid ones that could not be moved aside). */
  hidden: unknown[];
}

function readQuarantine(): QuarantinedEntry[] {
  try {
    const raw = localStorage.getItem(QUARANTINE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as QuarantinedEntry[]) : [];
  } catch {
    return [];
  }
}

/** Moves entries aside. Returns false when storage refuses (e.g. it is full). */
function quarantine(entries: QuarantinedEntry[]): boolean {
  try {
    localStorage.setItem(QUARANTINE_KEY, JSON.stringify([...readQuarantine(), ...entries]));
    return true;
  } catch {
    return false;
  }
}

export function quarantinedEntries(): QuarantinedEntry[] {
  return readQuarantine();
}

export function discardQuarantine(): void {
  localStorage.removeItem(QUARANTINE_KEY);
}

/** Deletes every simulation stored in this browser, even when the stored data is unreadable. */
export function clearLocalSimulations(): void {
  localStorage.removeItem(LOCAL_SIMULATIONS_KEY);
}

export class LocalSimulationRepository implements SimulationRepository {
  readonly kind = "local" as const;
  private lastIssues: StorageIssues = NO_ISSUES;

  issues(): StorageIssues {
    return this.lastIssues;
  }

  private snapshot(): Snapshot {
    let raw: string | null;
    try {
      raw = localStorage.getItem(LOCAL_SIMULATIONS_KEY);
    } catch (error) {
      throw new StorageError("This browser blocked access to saved simulations.", error);
    }
    if (!raw) {
      this.lastIssues = { invalid: readQuarantine().length, newer: 0 };
      return { sims: [], hidden: [] };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = undefined;
    }
    if (!Array.isArray(parsed)) {
      // The whole store is unreadable: move the text aside rather than overwrite it.
      const entry = { quarantinedAt: new Date().toISOString(), id: null, reason: "Saved data was not a readable list.", data: raw };
      if (!quarantine([entry])) {
        throw new StorageError("Saved simulations in this browser are unreadable, and there is no room to set them aside. Delete local simulations in Settings to start again.");
      }
      localStorage.removeItem(LOCAL_SIMULATIONS_KEY);
      this.lastIssues = { invalid: readQuarantine().length, newer: 0 };
      return { sims: [], hidden: [] };
    }

    const sims: Simulation[] = [];
    const hidden: unknown[] = [];
    const bad: QuarantinedEntry[] = [];
    let newer = 0;
    const seen = new Set<string>();
    for (const item of parsed) {
      const entry = parseStoredSimulation(item);
      if (entry.status === "ok") {
        if (seen.has(entry.simulation.id)) continue; // keep the first copy of a duplicated id
        seen.add(entry.simulation.id);
        sims.push(entry.simulation);
      } else if (entry.status === "newer") {
        newer += 1;
        hidden.push(item);
      } else {
        bad.push({ quarantinedAt: new Date().toISOString(), id: entry.id, reason: entry.reason, data: item });
      }
    }
    let stuck = 0;
    if (bad.length > 0) {
      if (quarantine(bad)) {
        this.write({ sims, hidden });
      } else {
        // No room to move them aside: leave them where they are, hidden.
        hidden.push(...bad.map((b) => b.data));
        stuck = bad.length;
      }
    }
    this.lastIssues = { invalid: readQuarantine().length + stuck, newer };
    return { sims, hidden };
  }

  private write({ sims, hidden }: Snapshot): void {
    try {
      localStorage.setItem(LOCAL_SIMULATIONS_KEY, JSON.stringify([...hidden, ...sims]));
    } catch (error) {
      throw new StorageError("This browser refused to save. Storage may be full or disabled.", error);
    }
  }

  async list(): Promise<Simulation[]> {
    return this.snapshot().sims.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  /** Synchronous save: used directly when the page is closing. */
  saveNow(simulation: Simulation, mode: SaveMode): number {
    const snap = this.snapshot();
    const i = snap.sims.findIndex((s) => s.id === simulation.id);
    const stored = i >= 0 ? snap.sims[i] : undefined;
    const base = simulation.revision ?? 0;
    if (mode === "create" && stored) throw new ConflictError("exists", conflictMessage("exists"));
    if (mode === "update") {
      if (!stored) throw new ConflictError("deleted", conflictMessage("deleted"));
      if ((stored.revision ?? 0) !== base) throw new ConflictError("changed", conflictMessage("changed"));
    }
    const revision = Math.max(stored?.revision ?? 0, base) + 1;
    const next = { ...simulation, revision };
    if (stored) snap.sims[i] = next;
    else snap.sims.push(next);
    this.write(snap);
    return revision;
  }

  async save(simulation: Simulation, mode: SaveMode): Promise<number> {
    return this.saveNow(simulation, mode);
  }

  async remove(id: string): Promise<void> {
    const snap = this.snapshot();
    this.write({ ...snap, sims: snap.sims.filter((s) => s.id !== id) });
  }
}

const SEEDED_KEY = "whatif.seeded.v1";
export function hasSeededSamples(): boolean {
  return localStorage.getItem(SEEDED_KEY) === "1";
}
export function markSamplesSeeded(): void {
  localStorage.setItem(SEEDED_KEY, "1");
}
