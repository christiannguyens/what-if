import type { Simulation } from "../../types/domain";
import type { ScoreReport } from "../../engine/scoring";

export interface WorkspaceProps {
  sim: Simulation;
  report: ScoreReport;
  mutate: (fn: (s: Simulation) => Simulation) => void;
  regenerateOne: (scenarioId: string) => Promise<void>;
  /** "all", a scenario id being regenerated, or null. */
  busy: string | null;
  aiAvailable: boolean;
  goTo: (tab: "overview" | "scenarios" | "scoring" | "visualize" | "simulate" | "sensitivity" | "inputs") => void;
}
