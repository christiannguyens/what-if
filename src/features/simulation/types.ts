import type { Simulation } from "../../types/domain";
import type { ScoreReport } from "../../engine/scoring";

export interface WorkspaceProps {
  sim: Simulation;
  report: ScoreReport;
  mutate: (fn: (s: Simulation) => Simulation) => void;
  /** Rebuild one scenario. useAi defaults to whether AI is available. */
  regenerateOne: (scenarioId: string, useAi?: boolean) => Promise<void>;
  /** "all", a scenario id being regenerated, or null. */
  busy: string | null;
  aiAvailable: boolean;
  /** Provider name for labels, e.g. "Gemini" or "Claude". */
  aiLabel: string;
  /** Switch tab. "visualize", "simulate" and "sensitivity" are older names, mapped to their new places. */
  goTo: (tab: WorkspaceTab | LegacyTab) => void;
  /** Sub-view within the current tab (e.g. "compare", "drivers"), kept in the URL. */
  view: string | null;
  setView: (view: string | null) => void;
}

export type WorkspaceTab = "overview" | "scenarios" | "scoring" | "uncertainty" | "inputs";
export type LegacyTab = "visualize" | "simulate" | "sensitivity";

/** Where links to the old seven-tab layout now land. */
export const LEGACY_TABS: Record<LegacyTab, { tab: WorkspaceTab; view: string }> = {
  visualize: { tab: "scenarios", view: "compare" },
  simulate: { tab: "uncertainty", view: "simulation" },
  sensitivity: { tab: "uncertainty", view: "drivers" },
};
