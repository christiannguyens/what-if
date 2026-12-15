import type { SupabaseClient } from "@supabase/supabase-js";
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

/**
 * Stores each simulation as a JSONB document in `public.simulations`
 * (see supabase/migrations). The `revision` column guards against two tabs or
 * devices overwriting each other: updates only apply when it still matches.
 */
export class SupabaseSimulationRepository implements SimulationRepository {
  readonly kind = "supabase" as const;
  private lastIssues: StorageIssues = NO_ISSUES;
  constructor(private readonly client: SupabaseClient, private readonly userId: string) {}

  issues(): StorageIssues {
    return this.lastIssues;
  }

  async list(): Promise<Simulation[]> {
    const { data, error } = await this.client
      .from("simulations")
      .select("data, revision")
      .order("updated_at", { ascending: false });
    if (error) throw new StorageError(`Could not load simulations: ${error.message}`, error);
    const sims: Simulation[] = [];
    let invalid = 0;
    let newer = 0;
    for (const row of data ?? []) {
      const raw = row.data as unknown;
      const withRevision = raw && typeof raw === "object" ? { ...raw, revision: row.revision ?? 0 } : raw;
      const entry = parseStoredSimulation(withRevision);
      if (entry.status === "ok") sims.push(entry.simulation);
      else if (entry.status === "newer") newer += 1;
      else invalid += 1; // left untouched in the table; rows are only ever written one at a time
    }
    this.lastIssues = { invalid, newer };
    return sims;
  }

  private async storedRevision(id: string): Promise<number | null> {
    const { data, error } = await this.client.from("simulations").select("revision").eq("id", id).maybeSingle();
    if (error) throw new StorageError(`Could not check the saved copy: ${error.message}`, error);
    return data ? (data.revision as number) ?? 0 : null;
  }

  private row(simulation: Simulation, revision: number) {
    return {
      title: simulation.title,
      data: { ...simulation, revision },
      updated_at: simulation.updatedAt,
      revision,
    };
  }

  async save(simulation: Simulation, mode: SaveMode): Promise<number> {
    const base = simulation.revision ?? 0;

    if (mode === "create") {
      const { error } = await this.client.from("simulations").insert({
        id: simulation.id,
        user_id: this.userId,
        created_at: simulation.createdAt,
        ...this.row(simulation, 1),
      });
      if (error?.code === "23505") throw new ConflictError("exists", conflictMessage("exists"));
      if (error) throw new StorageError(`Could not save "${simulation.title}": ${error.message}`, error);
      return 1;
    }

    if (mode === "force") {
      const current = await this.storedRevision(simulation.id);
      const revision = Math.max(current ?? 0, base) + 1;
      const { error } = await this.client.from("simulations").upsert({
        id: simulation.id,
        user_id: this.userId,
        created_at: simulation.createdAt,
        ...this.row(simulation, revision),
      });
      if (error) throw new StorageError(`Could not save "${simulation.title}": ${error.message}`, error);
      return revision;
    }

    const revision = base + 1;
    const { data, error } = await this.client
      .from("simulations")
      .update(this.row(simulation, revision))
      .eq("id", simulation.id)
      .eq("revision", base)
      .select("id");
    if (error) throw new StorageError(`Could not save "${simulation.title}": ${error.message}`, error);
    if (!data || data.length === 0) {
      const current = await this.storedRevision(simulation.id);
      throw new ConflictError(current === null ? "deleted" : "changed", conflictMessage(current === null ? "deleted" : "changed"));
    }
    return revision;
  }

  async remove(id: string): Promise<void> {
    const { data, error } = await this.client.from("simulations").delete().eq("id", id).select("id");
    if (error) throw new StorageError(`Could not delete simulation: ${error.message}`, error);
    if (!data || data.length === 0) {
      // Nothing deleted: fine if it is already gone, an error if it is still there (e.g. blocked by a policy).
      if ((await this.storedRevision(id)) !== null) throw new StorageError("The server refused to delete this simulation.");
    }
  }
}
