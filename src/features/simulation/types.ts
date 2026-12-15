import type { Simulation } from "../../types/domain";
import type { ScoreReport } from "../../engine/scoring";

export interface WorkspaceProps {
  sim: Simulation;
  report: ScoreReport;
  mutate: (fn: (s: Simulation) => Simulation) => void;
  /** Rebuild one scenario. useAi defaults to whether Claude is available. */
  regenerateOne: (scenarioId: string, useAi?: boolean) => Promise<void>;
  /** "all", a scenario id being regenerated, or null. */
  busy: string | null;
  aiAvailable: boolean;
  goTo: (tab: "overview" | "scenarios" | "scoring" | "visualize" | "simulate" | "sensitivity" | "inputs") => void;
}
