/**
 * Transparent weighted scoring.
 *
 *   share_c      = weight_c / Σ weight
 *   contribution = share_c × rating_c × 10          (points out of 100)
 *   total        = Σ contribution                    (0–100)
 *
 * Uncertainty: every rating is widened by a spread that depends on its stated
 * confidence (high ±1, medium ±2, low ±3). A missing rating is scored at the
 * neutral midpoint (5) with the widest spread (±5) and flagged, so missing
 * data widens the band instead of silently inflating or deflating a score.
 */
import type { Criterion, CriterionRating, Level, Scenario } from "../types/domain";
import { clamp } from "../lib/format";

export const CONFIDENCE_SPREAD: Record<Level, number> = { high: 1, medium: 2, low: 3 };
export const MISSING_VALUE = 5;
export const MISSING_SPREAD = 5;

export interface Contribution {
  criterionId: string;
  criterionName: string;
  weight: number;
  share: number;
  /** Rating used in the calculation (midpoint when missing). */
  rating: number;
  rawRating: number | null;
  imputed: boolean;
  confidence: Level | null;
  points: number;
  pointsLow: number;
  pointsHigh: number;
  rationale: string;
  source: CriterionRating["source"] | null;
}

export interface ScenarioScore {
  scenarioId: string;
  slot: number;
  name: string;
  total: number;
  low: number;
  high: number;
  /** Share of total weight backed by a real rating (0–1). */
  coverage: number;
  contributions: Contribution[];
  rank: number;
}

export interface SensitivityFinding {
  criterionId: string;
  criterionName: string;
  challengerId: string;
  challengerName: string;
  currentWeight: number;
  /** Weight at which leader and challenger tie. */
  thresholdWeight: number;
  direction: "increase" | "decrease";
}

export interface CriterionEdge {
  criterionId: string;
  criterionName: string;
  /** Rating difference (a − b) on the 0–10 scale. */
  delta: number;
  /** Difference in weighted points (a − b), out of 100. */
  weightedDelta: number;
}

export interface PairwiseTradeoff {
  aId: string;
  bId: string;
  aAdvantages: CriterionEdge[];
  bAdvantages: CriterionEdge[];
  netPoints: number;
}

export interface ScoreReport {
  scores: ScenarioScore[];
  /** Scenario ids from best to worst. */
  ranking: string[];
  leaderId: string | null;
  runnerUpId: string | null;
  margin: number;
  /** Leader and runner-up uncertainty bands overlap. */
  tooCloseToCall: boolean;
  totalWeight: number;
  shares: Array<{ criterionId: string; name: string; weight: number; share: number }>;
  sensitivity: SensitivityFinding[];
  tradeoffs: PairwiseTradeoff[];
  missingRatings: number;
  warnings: string[];
}

function effectiveRating(r: CriterionRating | undefined): { value: number; spread: number; imputed: boolean } {
  if (!r || r.value == null || !Number.isFinite(r.value)) {
    return { value: MISSING_VALUE, spread: MISSING_SPREAD, imputed: true };
  }
  return { value: clamp(r.value, 0, 10), spread: CONFIDENCE_SPREAD[r.confidence] ?? 2, imputed: false };
}

export function scoreScenario(scenario: Scenario, criteria: Criterion[], totalWeight: number): Omit<ScenarioScore, "rank"> {
  let total = 0;
  let low = 0;
  let high = 0;
  let coveredWeight = 0;
  const contributions: Contribution[] = criteria.map((c) => {
    const rating = scenario.ratings.find((r) => r.criterionId === c.id);
    const eff = effectiveRating(rating);
    const weight = Math.max(0, c.weight);
    const share = totalWeight > 0 ? weight / totalWeight : 0;
    const points = share * eff.value * 10;
    const pointsLow = share * clamp(eff.value - eff.spread, 0, 10) * 10;
    const pointsHigh = share * clamp(eff.value + eff.spread, 0, 10) * 10;
    total += points;
    low += pointsLow;
    high += pointsHigh;
    if (!eff.imputed) coveredWeight += weight;
    return {
      criterionId: c.id,
      criterionName: c.name,
      weight,
      share,
      rating: eff.value,
      rawRating: rating?.value ?? null,
      imputed: eff.imputed,
      confidence: rating && !eff.imputed ? rating.confidence : null,
      points,
      pointsLow,
      pointsHigh,
      rationale: rating?.rationale ?? "",
      source: rating?.source ?? null,
    };
  });
  return {
    scenarioId: scenario.id,
    slot: scenario.slot,
    name: scenario.name,
    total,
    low,
    high,
    coverage: totalWeight > 0 ? coveredWeight / totalWeight : 0,
    contributions,
  };
}

export function computeScoreReport(scenarios: Scenario[], criteria: Criterion[]): ScoreReport {
  const totalWeight = criteria.reduce((s, c) => s + Math.max(0, c.weight), 0);
  const warnings: string[] = [];
  if (criteria.length === 0) warnings.push("No criteria defined. Add at least one criterion to score scenarios.");
  else if (totalWeight === 0) warnings.push("Every criterion has zero importance, so all scores are zero.");

  const raw = scenarios.map((s) => scoreScenario(s, criteria, totalWeight));
  const sorted = [...raw].sort((a, b) => b.total - a.total || a.slot - b.slot);
  const scores: ScenarioScore[] = raw.map((s) => ({ ...s, rank: sorted.findIndex((x) => x.scenarioId === s.scenarioId) + 1 }));

  const leader = sorted[0] ?? null;
  const runner = sorted[1] ?? null;
  const margin = leader && runner ? leader.total - runner.total : 0;
  const tooCloseToCall = Boolean(leader && runner && runner.high >= leader.low);

  const missingRatings = raw.reduce((n, s) => n + s.contributions.filter((c) => c.imputed).length, 0);
  if (missingRatings > 0) {
    warnings.push(
      `${missingRatings} rating${missingRatings === 1 ? " is" : "s are"} missing and scored at the neutral midpoint (5/10) with maximum uncertainty.`,
    );
  }

  const shares = criteria.map((c) => ({
    criterionId: c.id,
    name: c.name,
    weight: Math.max(0, c.weight),
    share: totalWeight > 0 ? Math.max(0, c.weight) / totalWeight : 0,
  }));

  const sensitivity =
    leader && totalWeight > 0
      ? sorted
          .slice(1)
          .flatMap((challenger) => findFlipPoints(leader, challenger, criteria))
      : [];

  const tradeoffs = leader ? sorted.slice(1).map((other) => pairwise(leader, other)) : [];

  return {
    scores,
    ranking: sorted.map((s) => s.scenarioId),
    leaderId: leader?.scenarioId ?? null,
    runnerUpId: runner?.scenarioId ?? null,
    margin,
    tooCloseToCall,
    totalWeight,
    shares,
    sensitivity,
    tradeoffs,
    missingRatings,
    warnings,
  };
}

/**
 * For each criterion, find the weight at which `challenger` would tie `leader`
 * with every other weight held constant. Only thresholds reachable within the
 * 0–100 importance range are reported.
 */
export function findFlipPoints(
  leader: Omit<ScenarioScore, "rank">,
  challenger: Omit<ScenarioScore, "rank">,
  criteria: Criterion[],
): SensitivityFinding[] {
  const findings: SensitivityFinding[] = [];
  const d = new Map<string, number>();
  for (const c of criteria) {
    const l = leader.contributions.find((x) => x.criterionId === c.id)?.rating ?? MISSING_VALUE;
    const r = challenger.contributions.find((x) => x.criterionId === c.id)?.rating ?? MISSING_VALUE;
    d.set(c.id, l - r);
  }
  for (const c of criteria) {
    const dc = d.get(c.id) ?? 0;
    if (Math.abs(dc) < 1e-9) continue;
    let rest = 0;
    for (const other of criteria) {
      if (other.id === c.id) continue;
      rest += Math.max(0, other.weight) * (d.get(other.id) ?? 0);
    }
    const threshold = -rest / dc;
    const current = Math.max(0, c.weight);
    if (!Number.isFinite(threshold) || threshold < 0 || threshold > 100) continue;
    if (Math.abs(threshold - current) < 0.5) continue;
    const direction = threshold > current ? "increase" : "decrease";
    // Only directions that actually flip the result: raising the weight helps
    // the challenger only where it is stronger (dc < 0), and lowering it helps
    // only where the leader is stronger (dc > 0).
    if ((direction === "increase" && dc > 0) || (direction === "decrease" && dc < 0)) continue;
    findings.push({
      criterionId: c.id,
      criterionName: c.name,
      challengerId: challenger.scenarioId,
      challengerName: challenger.name,
      currentWeight: current,
      thresholdWeight: threshold,
      direction,
    });
  }
  return findings.sort(
    (a, b) => Math.abs(a.thresholdWeight - a.currentWeight) - Math.abs(b.thresholdWeight - b.currentWeight),
  );
}

export function pairwise(a: Omit<ScenarioScore, "rank">, b: Omit<ScenarioScore, "rank">): PairwiseTradeoff {
  const aAdv: CriterionEdge[] = [];
  const bAdv: CriterionEdge[] = [];
  for (const ca of a.contributions) {
    const cb = b.contributions.find((x) => x.criterionId === ca.criterionId);
    if (!cb) continue;
    const delta = ca.rating - cb.rating;
    const edge: CriterionEdge = {
      criterionId: ca.criterionId,
      criterionName: ca.criterionName,
      delta,
      weightedDelta: ca.points - cb.points,
    };
    if (delta > 0) aAdv.push(edge);
    else if (delta < 0) bAdv.push(edge);
  }
  aAdv.sort((x, y) => y.weightedDelta - x.weightedDelta);
  bAdv.sort((x, y) => x.weightedDelta - y.weightedDelta);
  return { aId: a.scenarioId, bId: b.scenarioId, aAdvantages: aAdv, bAdvantages: bAdv, netPoints: a.total - b.total };
}

/** Plain-language explanation of how one scenario's score was produced. */
export function explainScore(score: Omit<ScenarioScore, "rank">): string {
  const top = [...score.contributions].sort((a, b) => b.points - a.points).slice(0, 2);
  const parts = top.map((c) => `${c.criterionName} (${c.rating.toFixed(1)}/10 × ${Math.round(c.share * 100)}% = ${c.points.toFixed(1)} pts)`);
  const missing = score.contributions.filter((c) => c.imputed).length;
  return `${score.total.toFixed(1)} of 100. Largest contributors: ${parts.join(", ")}.${
    missing ? ` ${missing} rating${missing === 1 ? "" : "s"} missing (scored at midpoint).` : ""
  } Plausible range ${score.low.toFixed(0)}–${score.high.toFixed(0)} given stated confidence.`;
}
