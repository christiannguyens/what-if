import type { Simulation } from "../../types/domain";

/** Persistence boundary. UI code never touches localStorage or Supabase directly. */
export interface SimulationRepository {
  readonly kind: "local" | "supabase";
  list(): Promise<Simulation[]>;
  save(simulation: Simulation): Promise<void>;
  remove(id: string): Promise<void>;
}

export class StorageError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = "StorageError";
  }
}

/** Light structural check for data coming back from storage. */
export function isSimulationLike(value: unknown): value is Simulation {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === "string" &&
    typeof v.title === "string" &&
    typeof v.input === "object" && v.input !== null &&
    Array.isArray(v.scenarios)
  );
}
