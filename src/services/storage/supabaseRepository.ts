import type { SupabaseClient } from "@supabase/supabase-js";
import type { Simulation } from "../../types/domain";
import { isSimulationLike, StorageError, type SimulationRepository } from "./repository";

/** Stores each simulation as a JSONB document in `public.simulations` (see supabase/migrations). */
export class SupabaseSimulationRepository implements SimulationRepository {
  readonly kind = "supabase" as const;
  constructor(private readonly client: SupabaseClient, private readonly userId: string) {}

  async list(): Promise<Simulation[]> {
    const { data, error } = await this.client
      .from("simulations")
      .select("data")
      .order("updated_at", { ascending: false });
    if (error) throw new StorageError(`Could not load simulations: ${error.message}`, error);
    return (data ?? []).map((row) => row.data as unknown).filter(isSimulationLike);
  }

  async save(simulation: Simulation): Promise<void> {
    const { error } = await this.client.from("simulations").upsert({
      id: simulation.id,
      user_id: this.userId,
      title: simulation.title,
      data: simulation,
      created_at: simulation.createdAt,
      updated_at: simulation.updatedAt,
    });
    if (error) throw new StorageError(`Could not save "${simulation.title}": ${error.message}`, error);
  }

  async remove(id: string): Promise<void> {
    const { error } = await this.client.from("simulations").delete().eq("id", id);
    if (error) throw new StorageError(`Could not delete simulation: ${error.message}`, error);
  }
}
