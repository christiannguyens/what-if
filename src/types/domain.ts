/**
 * Core domain model for WHAT IF?
 *
 * Every piece of content that is not structural carries a `Provenance` so the
 * UI can always distinguish what the user said, what a model estimated, what
 * the app calculated, and what the user verified against an external source.
 */

export type Provenance =
  /** Entered or edited by the user. */
  | "user"
  /** Estimated by the AI model. Hypothetical, unverified. */
  | "ai"
  /** Produced by the built-in template generator from the user's inputs. */
  | "template"
  /** Derived deterministically by the scoring engine. */
  | "calculated"
  /** Confirmed by the user against an external source they cite. */
  | "verified"
  /** Illustrative sample content shipped with the app. */
  | "sample"
  /** Predicted by a trained model in the analytics service. */
  | "model";

export type Level = "low" | "medium" | "high";

export type DecisionCategory =
  | "Career"
  | "Education"
  | "Finance"
  | "Housing"
  | "Business"
  | "Personal"
  | "Other";

export interface DecisionOption {
  id: string;
  label: string;
  description: string;
}

/**
 * How a criterion's ratings are obtained:
 *  - "rated": rated 0–10 per scenario by the user or the AI (default);
 *  - "cost" / "time": derived from each scenario's cost or duration estimate
 *    (see engine/derived.ts), so those estimates count in the score.
 */
export type CriterionKind = "rated" | "cost" | "time";

export interface Criterion {
  id: string;
  name: string;
  /** What a high (favorable) rating means for this criterion. */
  description: string;
  /** Importance from 0 (ignore) to 100 (critical). Normalized when scoring. */
  weight: number;
  /** Absent means "rated". */
  kind?: CriterionKind;
}

export interface Constraints {
  budget: number | null;
  currency: string;
  timeHorizonMonths: number | null;
  hoursPerWeek: number | null;
  riskTolerance: Level;
  other: string[];
}

export interface DecisionInput {
  title: string;
  category: DecisionCategory;
  situation: string;
  options: DecisionOption[];
  goals: string[];
  constraints: Constraints;
  criteria: Criterion[];
}

export interface Assumption {
  id: string;
  text: string;
  confidence: Level;
  source: Provenance;
  /** Free-text citation when source === "verified". */
  verificationNote?: string;
}

export interface Risk {
  id: string;
  text: string;
  likelihood: Level;
  impact: Level;
  mitigation: string;
  source: Provenance;
}

export interface RangeEstimate {
  low: number | null;
  high: number | null;
  basis: string;
  source: Provenance;
}

export interface CostEstimate extends RangeEstimate {
  currency: string;
}

export interface TimeEstimate extends RangeEstimate {
  /** low/high are durations in months. */
  hoursPerWeek: number | null;
}

export interface CriterionRating {
  criterionId: string;
  /** 0–10, higher is more favorable. null = no estimate available. */
  value: number | null;
  rationale: string;
  confidence: Level;
  source: Provenance;
}

export interface Milestone {
  id: string;
  label: string;
  startMonth: number;
  endMonth: number;
}

export interface ListItem {
  id: string;
  text: string;
  source: Provenance;
}

export interface Scenario {
  id: string;
  /** Position in the comparison (0, 1, 2) — drives color and letter. */
  slot: number;
  optionId: string | null;
  name: string;
  summary: string;
  description: string;
  benefits: ListItem[];
  drawbacks: ListItem[];
  cost: CostEstimate;
  time: TimeEstimate;
  assumptions: Assumption[];
  risks: Risk[];
  ratings: CriterionRating[];
  milestones: Milestone[];
  assessment: string;
  missingInformation: string[];
  /** Where the scenario as a whole came from. */
  origin: Provenance;
  userEdited: boolean;
  generatedAt: string;
}

export interface GenerationMeta {
  engine: "ai" | "template" | "sample";
  model: string | null;
  generatedAt: string;
  caveats: string[];
  missingInformation: string[];
  /** Non-fatal problems, e.g. "AI unavailable — template used". */
  warnings: string[];
}

/* ------------------------------------------------------------------------ */
/* Monte Carlo / uncertainty                                                */
/* ------------------------------------------------------------------------ */

export type Distribution =
  | { kind: "triangular"; min: number; mode: number; max: number }
  | { kind: "uniform"; min: number; max: number }
  | { kind: "normal"; mean: number; sd: number; min: number | null; max: number | null }
  | { kind: "fixed"; value: number }
  /**
   * Given percentiles (e.g. a model's P2.5 / P10 / P50 / P90 / P97.5), joined
   * by straight lines. Beyond the outermost points the outer segment's slope
   * continues to p = 0 and p = 1, kept within min and max.
   */
  | { kind: "quantiles"; points: QuantilePoint[]; min: number | null; max: number | null };

export interface QuantilePoint {
  /** Cumulative probability, strictly between 0 and 1. */
  p: number;
  value: number;
}

export type DistributionKind = Distribution["kind"];

export interface DistributionOverride {
  distribution: Distribution;
  source: Provenance;
  /** e.g. "Model 'Relocation cost' v2 · 80% interval · synthetic data". */
  note?: string;
}

export interface AnalysisSettings {
  seed: number;
  trials: number;
  /** Scenario other scenarios are compared against. */
  baselineScenarioId: string | null;
  /** ± percentage of uncertainty applied to each criterion weight (0 = fixed weights). */
  weightUncertaintyPct: number;
  /** Keyed by variable key, e.g. `rating:<scenarioId>:<criterionId>`, `cost:<scenarioId>`. */
  overrides: Record<string, DistributionOverride>;
}

/** A copy of the scenarios taken before they were replaced, so the change can be undone. */
export interface ScenarioSnapshot {
  id: string;
  takenAt: string;
  /** e.g. "Before Regenerate all". */
  reason: string;
  scenarios: Scenario[];
  generation: GenerationMeta | null;
  analysis?: AnalysisSettings;
}

export interface Simulation {
  id: string;
  schemaVersion: 1;
  /**
   * Incremented by storage on every save. A save is refused when the stored
   * revision differs from the one this tab loaded, so two tabs or devices
   * cannot silently overwrite each other. Absent on never-saved objects.
   */
  revision?: number;
  title: string;
  createdAt: string;
  updatedAt: string;
  isSample: boolean;
  input: DecisionInput;
  scenarios: Scenario[];
  generation: GenerationMeta | null;
  /** Optional Monte Carlo settings; absent on simulations created before the analytics expansion. */
  analysis?: AnalysisSettings;
  /** Earlier scenario sets, newest first (see engine/history.ts). */
  history?: ScenarioSnapshot[];
}

export const SCENARIO_COUNT = 3;
