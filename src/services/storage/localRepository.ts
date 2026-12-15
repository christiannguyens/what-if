import type { Simulation } from "../../types/domain";
import { isSimulationLike, StorageError, type SimulationRepository } from "./repository";

const KEY = "whatif.simulations.v1";

export class LocalSimulationRepository implements SimulationRepository {
  readonly kind = "local" as const;

  private read(): Simulation[] {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(isSimulationLike);
    } catch (error) {
      throw new StorageError("Saved simulations in this browser could not be read.", error);
    }
  }

  private write(list: Simulation[]): void {
    try {
      localStorage.setItem(KEY, JSON.stringify(list));
    } catch (error) {
      throw new StorageError("This browser refused to save. Storage may be full or disabled.", error);
    }
  }

  async list(): Promise<Simulation[]> {
    return this.read().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async save(simulation: Simulation): Promise<void> {
    const list = this.read();
    const i = list.findIndex((s) => s.id === simulation.id);
    if (i >= 0) list[i] = simulation;
    else list.push(simulation);
    this.write(list);
  }

  async remove(id: string): Promise<void> {
    this.write(this.read().filter((s) => s.id !== id));
  }
}

const SEEDED_KEY = "whatif.seeded.v1";
export function hasSeededSamples(): boolean {
  return localStorage.getItem(SEEDED_KEY) === "1";
}
export function markSamplesSeeded(): void {
  localStorage.setItem(SEEDED_KEY, "1");
}
