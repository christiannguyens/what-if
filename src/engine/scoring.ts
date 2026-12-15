/**
 * Transparent weighted scoring.
 *
 *   share_c      = weight_c / Σ weight
 *   contribution = share_c × rating_c × 10          (points out of 100)
 *   total        = Σ contribution                    (0–100)
 *
 * Ratings come from the user or the AI (0–10), or — for the opt-in cost and
 * duration criteria — from each scenario's estimate (engine/derived.ts). A
 * missing rating is scored at the neutral midpoint (5) and flagged.
 *
 * Uncertainty uses the same distributions as Monte Carlo (each rating is a
 * triangular window set by its confidence; a missing rating is Uniform 0–10;
 * cost and duration are triangular over their range; all independent). From
 * their means and variances the report derives, with a normal approximation:
 *   - each score's likely range (10th–90th percentile), and
 *   - the probability that the leader really is ahead of the runner-up.
 * The Monte Carlo tab computes the same quantities by simulation.
 *
 * No leader is named until every scenario has ratings covering at least
 * VERDICT_MIN_COVERAGE of the total importance: comparing a rated scenario
 * with an unrated one (scored at the midpoint) would be meaningless.
 */
import type { Constraints, Criterion, CriterionRating, DistributionOverride, Level, Scenario, Simulation } from "../types/domain";
import { clamp } from "../lib/format";
import { criterionKind, derivedRating, derivedScale, derivedSlope, estimateOf, type DerivedScale } from "./derived";
import { mean as distMean, normalCdf, sanitizeDistribution, variance as distVariance } from "./montecarlo/random";
import { analysisSettings, CONFIDENCE_SPREAD, ratingDistribution } from "./montecarlo/variables";

export { CONFIDENCE_SPREAD };
export const MISSING_VALUE = 5;
export const MISSING_SPREAD = 5;
/** Each scenario needs ratings covering this share of total importance before a leader is named. */
export const VERDICT_MIN_COVERAGE = 0.7;
/** Below this probability of being ahead of the runner-up, the result is "too close to call". */
export const CLOSE_CALL_PROBABILITY = 0.8;
/** z for the 10th/90th percentile. */
const Z90 = 1.2815515655446004;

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
  /** Points at the low and high end of the rating's own range. */
  pointsLow: number;
  pointsHigh: number;
  rationale: string;
  source: CriterionRating["source"] | null;
  /** Set when the rating is derived from the scenario's cost or duration estimate. */
  derivedFrom: "cost" | "time" | null;
  /** Mean and variance of the rating as simulated (for the uncertainty approximation). */
  simMean: number;
  simVariance: number;
}

export interface ScenarioScore {
  scenarioId: string;
  slot: number;
  name: string;
  total: number;
  /** Approximate 10th and 90th percentiles of the score under the stated uncertainty. */
  low: number;
  high: number;
  /** Share of total weight backed by a real rating or estimate (0–1). */
  coverage: number;
  contributions: Contribution[];
  rank: number;
}

export interface SensitivityFinding {
  criterionId: string;
  criterionName: string;
  /** The scenario that would lead after the change (full re-ranking, not just pairwise). */
  challengerId: string;
  challengerName: string;
  currentWeight: number;
  /** Exact importance at which the lead changes hands. */
  thresholdWeight: number;
  /** Nearest whole importance value (as the slider sets) at which the new leader is ahead. */
  flipWeight: number;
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

export type Verdict =
  | { kind: "empty"; reason: string }
  | {
      kind: "needs_ratings";
      /** Cells (scenario × rated criterion with importance > 0) that have a rating. */
      ratedCells: number;
      totalCells: number;
      /** Scenarios whose rated importance is below the threshold. */
      scenariosBelow: string[];
      minCoverage: number;
    }
  | {
      kind: "ranked";
      leaderId: string;
      runnerUpId: string | null;
      /** Approximate probability that the leader scores above the runner-up. */
      probLeaderAhead: number | null;
      close: boolean;
    };

export interface ScoreReport {
  scores: ScenarioScore[];
  /** Scenario ids from best to worst (by current score, even before a verdict). */
  ranking: string[];
  verdict: Verdict;
  /** Set only when the verdict is "ranked". */
  leaderId: string | null;
  runnerUpId: string | null;
  margin: number;
  /** The leader is ahead of the runner-up with probability below CLOSE_CALL_PROBABILITY. */
  tooCloseToCall: boolean;
  totalWeight: number;
  shares: Array<{ criterionId: string; name: string; weight: number; share: number }>;
  /** Weight changes that would change the leader, nearest first. Empty until ranked. */
  sensitivity: SensitivityFinding[];
  tradeoffs: PairwiseTradeoff[];
  missingRatings: number;
  warnings: string[];
}

export interface ScoreContext {
  /** Budget and time horizon, used as the reference for derived criteria. */
  constraints?: Partial<Constraints> | null;
  /** Monte Carlo overrides, so the uncertainty approximation matches the simulation. */
  overrides?: Record<string, DistributionOverride>;
}

/** Context for scoring a saved simulation: its constraints and Monte Carlo overrides. */
export function scoreContextFor(sim: Simulation): ScoreContext {
  return { constraints: sim.input.constraints, overrides: analysisSettings(sim).overrides };
}

/** The score report for a saved simulation (same inputs as its Monte Carlo run). */
export function scoreSimulation(sim: Simulation, criteria: Criterion[] = sim.input.criteria): ScoreReport {
  return computeScoreReport(sim.scenarios, criteria, scoreContextFor(sim));
}

interface Effective {
  value: number;
  low: number;
  high: number;
  imputed: boolean;
  confidence: Level | null;
  derivedFrom: "cost" | "time" | null;
  simMean: number;
  simVariance: number;
}

function effectiveRating(
  scenario: Scenario,
  criterion: Criterion,
  scale: DerivedScale | null,
  overrides: Record<string, DistributionOverride> | undefined,
): Effective {
  const kind = criterionKind(criterion);
  if (kind !== "rated") {
    const est = estimateOf(scenario, kind);
    if (est && scale) {
      const override = overrides?.[`${kind}:${scenario.id}`];
      const dist = override ? sanitizeDistribution(override.distribution) : null;
      const m = dist ? distMean(dist) : (est.low + est.mid + est.high) / 3;
      const v = dist ? distVariance(dist) : triangularVariance(est.low, est.mid, est.high);
      const slope = derivedSlope(scale);
      return {
        value: derivedRating(est.mid, scale),
        low: derivedRating(est.high, scale),
        high: derivedRating(est.low, scale),
        imputed: false,
        confidence: null,
        derivedFrom: kind,
        simMean: clamp(derivedRating(m, scale), 0, 10),
        simVariance: slope * slope * v,
      };
    }
    if (est && !scale) {
      // Every estimate is zero and there is no reference: all rate the same.
      return { value: 10, low: 10, high: 10, imputed: false, confidence: null, derivedFrom: kind, simMean: 10, simVariance: 0 };
    }
    return missing(kind, scenario, criterion, overrides);
  }
  const r = scenario.ratings.find((x) => x.criterionId === criterion.id);
  if (!r || r.value == null || !Number.isFinite(r.value)) return missing(null, scenario, criterion, overrides);
  const value = clamp(r.value, 0, 10);
  const spread = CONFIDENCE_SPREAD[r.confidence] ?? 2;
  const override = overrides?.[`rating:${scenario.id}:${criterion.id}`];
  const dist = sanitizeDistribution(override?.distribution ?? ratingDistribution(r));
  return {
    value,
    low: clamp(value - spread, 0, 10),
    high: clamp(value + spread, 0, 10),
    imputed: false,
    confidence: r.confidence,
    derivedFrom: null,
    simMean: distMean(dist),
    simVariance: distVariance(dist),
  };
}

function missing(
  derivedFrom: "cost" | "time" | null,
  scenario: Scenario,
  criterion: Criterion,
  overrides: Record<string, DistributionOverride> | undefined,
): Effective {
  const override = overrides?.[`rating:${scenario.id}:${criterion.id}`];
  const dist = sanitizeDistribution(override?.distribution ?? { kind: "uniform", min: 0, max: 10 });
  return {
    value: MISSING_VALUE,
    low: clamp(MISSING_VALUE - MISSING_SPREAD, 0, 10),
    high: clamp(MISSING_VALUE + MISSING_SPREAD, 0, 10),
    imputed: true,
    confidence: null,
    derivedFrom,
    simMean: distMean(dist),
    simVariance: distVariance(dist),
  };
}

function triangularVariance(a: number, c: number, b: number): number {
  return (a * a + b * b + c * c - a * b - a * c - b * c) / 18;
}

function scalesFor(criteria: Criterion[], scenarios: Scenario[], context?: ScoreContext): Map<string, DerivedScale | null> {
  const out = new Map<string, DerivedScale | null>();
  for (const c of criteria) {
    const kind = criterionKind(c);
    if (kind !== "rated") out.set(c.id, derivedScale(kind, scenarios, context?.constraints));
  }
  return out;
}

export function scoreScenario(
  scenario: Scenario,
  criteria: Criterion[],
  totalWeight: number,
  scales: Map<string, DerivedScale | null> = new Map(),
  context?: ScoreContext,
): Omit<ScenarioScore, "rank"> {
  let total = 0;
  let coveredWeight = 0;
  let simMean = 0;
  let simVar = 0;
  const contributions: Contribution[] = criteria.map((c) => {
    const rating = criterionKind(c) === "rated" ? scenario.ratings.find((r) => r.criterionId === c.id) : undefined;
    const eff = effectiveRating(scenario, c, scales.get(c.id) ?? null, context?.overrides);
    const weight = Math.max(0, c.weight);
    const share = totalWeight > 0 ? weight / totalWeight : 0;
    const points = share * eff.value * 10;
    total += points;
    simMean += share * eff.simMean * 10;
    simVar += share * share * eff.simVariance * 100;
    if (!eff.imputed) coveredWeight += weight;
    return {
      criterionId: c.id,
      criterionName: c.name,
      weight,
      share,
      rating: eff.value,
      rawRating: eff.derivedFrom ? (eff.imputed ? null : eff.value) : (rating?.value ?? null),
      imputed: eff.imputed,
      confidence: eff.confidence,
      points,
      pointsLow: share * eff.low * 10,
      pointsHigh: share * eff.high * 10,
      rationale: rating?.rationale ?? "",
      source: eff.derivedFrom ? (eff.imputed ? null : "calculated") : (rating?.source ?? null),
      derivedFrom: eff.derivedFrom,
      simMean: eff.simMean,
      simVariance: eff.simVariance,
    };
  });
  const sd = Math.sqrt(simVar);
  return {
    scenarioId: scenario.id,
    slot: scenario.slot,
    name: scenario.name,
    total,
    low: clamp(simMean - Z90 * sd, 0, 100),
    high: clamp(simMean + Z90 * sd, 0, 100),
    coverage: totalWeight > 0 ? coveredWeight / totalWeight : 0,
    contributions,
  };
}

/** Approximate P(score_a > score_b) from the simulated rating means and variances (independent ratings). */
export function probabilityAhead(a: Omit<ScenarioScore, "rank">, b: Omit<ScenarioScore, "rank">): number {
  let mu = 0;
  let v = 0;
  for (const ca of a.contributions) {
    const cb = b.contributions.find((x) => x.criterionId === ca.criterionId);
    if (!cb) continue;
    mu += ca.share * (ca.simMean - cb.simMean) * 10;
    v += ca.share * ca.share * (ca.simVariance + cb.simVariance) * 100;
  }
  if (v <= 1e-12) return mu > 1e-9 ? 1 : mu < -1e-9 ? 0 : 0.5;
  return normalCdf(mu / Math.sqrt(v));
}

export function computeScoreReport(scenarios: Scenario[], criteria: Criterion[], context?: ScoreContext): ScoreReport {
  const totalWeight = criteria.reduce((s, c) => s + Math.max(0, c.weight), 0);
  const warnings: string[] = [];
  if (criteria.length === 0) warnings.push("No criteria defined. Add at least one criterion to score scenarios.");
  else if (totalWeight === 0) warnings.push("Every criterion has zero importance, so all scores are zero.");

  const scales = scalesFor(criteria, scenarios, context);
  const raw = scenarios.map((s) => scoreScenario(s, criteria, totalWeight, scales, context));
  const sorted = [...raw].sort((a, b) => b.total - a.total || a.slot - b.slot);
  const scores: ScenarioScore[] = raw.map((s) => ({ ...s, rank: sorted.findIndex((x) => x.scenarioId === s.scenarioId) + 1 }));

  const missingRatings = raw.reduce((n, s) => n + s.contributions.filter((c) => c.imputed && c.weight > 0).length, 0);

  // Verdict.
  let verdict: Verdict;
  if (scenarios.length === 0) verdict = { kind: "empty", reason: "No scenarios yet." };
  else if (criteria.length === 0 || totalWeight === 0) verdict = { kind: "empty", reason: warnings[0] ?? "Nothing to score." };
  else {
    const below = raw.filter((s) => s.coverage < VERDICT_MIN_COVERAGE - 1e-9);
    if (below.length > 0) {
      const rated = criteria.filter((c) => criterionKind(c) === "rated" && c.weight > 0);
      const totalCells = rated.length * scenarios.length;
      const ratedCells = raw.reduce(
        (n, s) => n + s.contributions.filter((c) => !c.imputed && !c.derivedFrom && c.weight > 0).length,
        0,
      );
      verdict = { kind: "needs_ratings", ratedCells, totalCells, scenariosBelow: below.map((s) => s.scenarioId), minCoverage: VERDICT_MIN_COVERAGE };
    } else {
      const leader = sorted[0];
      const runner = sorted[1] ?? null;
      const p = runner ? probabilityAhead(leader, runner) : null;
      verdict = {
        kind: "ranked",
        leaderId: leader.scenarioId,
        runnerUpId: runner?.scenarioId ?? null,
        probLeaderAhead: p,
        close: p != null && p < CLOSE_CALL_PROBABILITY,
      };
    }
  }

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

  const ranked = verdict.kind === "ranked";
  const leader = ranked ? sorted[0] : null;
  const runner = ranked ? (sorted[1] ?? null) : null;

  return {
    scores,
    ranking: sorted.map((s) => s.scenarioId),
    verdict,
    leaderId: leader?.scenarioId ?? null,
    runnerUpId: runner?.scenarioId ?? null,
    margin: sorted[0] && sorted[1] ? sorted[0].total - sorted[1].total : 0,
    tooCloseToCall: verdict.kind === "ranked" && verdict.close,
    totalWeight,
    shares,
    sensitivity: leader ? findFlipPoints(raw, criteria, leader.scenarioId) : [],
    tradeoffs: leader ? sorted.slice(1).map((other) => pairwise(leader, other)) : [],
    missingRatings,
    warnings,
  };
}

/**
 * For each criterion, find the nearest importance values (above and below the
 * current one, within 0–100) at which a different scenario would lead, with
 * every other weight held constant. All scenarios are re-ranked at each
 * candidate point, so the named challenger is the scenario that would
 * actually lead. Findings are sorted by how small the change is.
 *
 * As a function of one weight w, a scenario's score is
 *   S_s(w) = (A_s + w·r_s) / (W + w) × 10
 * (A_s and W from the other criteria), so two scenarios cross where
 *   w = (A_b − A_a) / (r_a − r_b).
 */
export function findFlipPoints(
  scores: Array<Omit<ScenarioScore, "rank">>,
  criteria: Criterion[],
  leaderId: string,
): SensitivityFinding[] {
  const findings: SensitivityFinding[] = [];
  const ratingOf = (s: Omit<ScenarioScore, "rank">, id: string) => s.contributions.find((x) => x.criterionId === id)?.rating ?? MISSING_VALUE;

  for (const c of criteria) {
    const current = Math.max(0, c.weight);
    let W = 0;
    for (const o of criteria) if (o.id !== c.id) W += Math.max(0, o.weight);
    const A = scores.map((s) => {
      let acc = 0;
      for (const o of criteria) if (o.id !== c.id) acc += Math.max(0, o.weight) * ratingOf(s, o.id);
      return acc;
    });
    const r = scores.map((s) => ratingOf(s, c.id));
    const leaderAt = (w: number): string | null => {
      if (W + w <= 0) return null;
      let best = -Infinity;
      let bestIdx = -1;
      for (let i = 0; i < scores.length; i++) {
        const v = (A[i] + w * r[i]) / (W + w);
        if (v > best + 1e-12 || (Math.abs(v - best) <= 1e-12 && bestIdx >= 0 && scores[i].slot < scores[bestIdx].slot)) {
          best = v;
          bestIdx = i;
        }
      }
      return bestIdx >= 0 ? scores[bestIdx].scenarioId : null;
    };
    if (leaderAt(current) !== leaderId) continue;

    const crossings: number[] = [];
    for (let i = 0; i < scores.length; i++) {
      for (let j = i + 1; j < scores.length; j++) {
        if (Math.abs(r[i] - r[j]) < 1e-12) continue;
        const w = (A[j] - A[i]) / (r[i] - r[j]);
        if (Number.isFinite(w) && w >= 0 && w <= 100 && W + w > 0) crossings.push(w);
      }
    }

    for (const direction of ["increase", "decrease"] as const) {
      const candidates = crossings
        .filter((w) => (direction === "increase" ? w >= current : w <= current))
        .sort((a, b) => (direction === "increase" ? a - b : b - a));
      for (const w of candidates) {
        const probe = direction === "increase" ? Math.min(100, w + 1e-6) : Math.max(0, w - 1e-6);
        const next = leaderAt(probe);
        if (!next || next === leaderId) continue;
        // Nearest whole number the slider can be set to, past the crossing.
        const flipWeight = direction === "increase" ? Math.floor(w) + 1 : Math.ceil(w) - 1;
        if (flipWeight < 0 || flipWeight > 100 || leaderAt(flipWeight) === leaderId) break;
        const challenger = scores.find((s) => s.scenarioId === next)!;
        findings.push({
          criterionId: c.id,
          criterionName: c.name,
          challengerId: next,
          challengerName: challenger.name,
          currentWeight: current,
          thresholdWeight: w,
          flipWeight,
          direction,
        });
        break;
      }
    }
  }
  return findings.sort((a, b) => Math.abs(a.thresholdWeight - a.currentWeight) - Math.abs(b.thresholdWeight - b.currentWeight));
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

/**
 * Scenarios with the calculated cost/duration ratings filled in, for charts
 * and tables that read ratings directly. Never saved.
 */
export function scenariosForDisplay(scenarios: Scenario[], report: ScoreReport): Scenario[] {
  return scenarios.map((s) => {
    const score = report.scores.find((x) => x.scenarioId === s.id);
    const derived = score?.contributions.filter((c) => c.derivedFrom) ?? [];
    if (derived.length === 0) return s;
    const extra: CriterionRating[] = derived.map((c) => ({
      criterionId: c.criterionId,
      value: c.imputed ? null : Math.round(c.rating * 10) / 10,
      rationale: c.imputed
        ? `No ${c.derivedFrom === "cost" ? "cost" : "duration"} estimate yet.`
        : `Calculated from the ${c.derivedFrom === "cost" ? "cost" : "duration"} estimate.`,
      confidence: "medium",
      source: "calculated",
    }));
    return { ...s, ratings: [...s.ratings.filter((r) => !extra.some((e) => e.criterionId === r.criterionId)), ...extra] };
  });
}

/** Plain-language explanation of how one scenario's score was produced. */
export function explainScore(score: Omit<ScenarioScore, "rank">): string {
  const top = [...score.contributions].sort((a, b) => b.points - a.points).slice(0, 2);
  const parts = top.map((c) => `${c.criterionName} (${c.rating.toFixed(1)}/10 × ${Math.round(c.share * 100)}% = ${c.points.toFixed(1)} pts)`);
  const missingCount = score.contributions.filter((c) => c.imputed && c.weight > 0).length;
  return `${score.total.toFixed(1)} of 100. Largest contributors: ${parts.join(", ")}.${
    missingCount ? ` ${missingCount} rating${missingCount === 1 ? "" : "s"} missing (scored at midpoint).` : ""
  } Likely range ${score.low.toFixed(0)}–${score.high.toFixed(0)} (10th–90th percentile under the stated uncertainty, approximate).`;
}
