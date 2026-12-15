import type { Simulation } from "../../types/domain";

/**
 * How a save treats what is already stored:
 *  - "create": the simulation must not exist yet;
 *  - "update": the stored copy must still be at the revision this tab last
 *    saw (`simulation.revision`); otherwise another tab or device changed or
 *    deleted it, and the save fails with a `ConflictError`;
 *  - "force": write regardless (used after the user chooses "keep mine").
 */
export type SaveMode = "create" | "update" | "force";

/** Persistence boundary. UI code never touches localStorage or Supabase directly. */
export interface SimulationRepository {
  readonly kind: "local" | "supabase";
  /** Valid simulations, newest first. Invalid entries are reported through `issues()`, never thrown. */
  list(): Promise<Simulation[]>;
  /** Returns the revision now stored. */
  save(simulation: Simulation, mode: SaveMode): Promise<number>;
  remove(id: string): Promise<void>;
  /** Problems found by the most recent `list()`. */
  issues(): StorageIssues;
}

export interface StorageIssues {
  /** Entries that failed validation and were moved aside (local) or hidden (cloud). */
  invalid: number;
  /** Entries written by a newer version of the app: kept untouched, hidden here. */
  newer: number;
}

export const NO_ISSUES: StorageIssues = { invalid: 0, newer: 0 };

export class StorageError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = "StorageError";
  }
}

export type ConflictReason = "changed" | "deleted" | "exists";

export class ConflictError extends StorageError {
  constructor(readonly reason: ConflictReason, message: string) {
    super(message);
    this.name = "ConflictError";
  }
}

export function conflictMessage(reason: ConflictReason): string {
  if (reason === "deleted") return "It was deleted in another tab or on another device.";
  if (reason === "exists") return "A simulation with this id already exists.";
  return "It was changed in another tab or on another device.";
}
