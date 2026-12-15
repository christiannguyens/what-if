/**
 * Criteria derived from estimates instead of rated by hand.
 *
 * A "cost" or "time" criterion turns each scenario's cost or duration
 * estimate into a 0–10 rating on a transparent linear scale:
 *
 *   rating = 10 × (1 − value ÷ (2 × reference)), clipped to 0–10
 *
 * so a value of 0 rates 10, the reference rates 5, and twice the reference or
 * more rates 0. The reference is the stated budget (cost) or time horizon
 * (duration) when given, otherwise the largest estimate among the scenarios.
 * The estimate's own range carries through Monte Carlo: each trial converts
 * the sampled cost or duration with the same formula.
 */
import type { Constraints, Criterion, CriterionKind, Scenario } from "../types/domain";
import { formatMoney } from "../lib/format";

export type DerivedKind = Exclude<CriterionKind, "rated">;

export interface DerivedScale {
  kind: DerivedKind;
  /** Value that rates 5/10. */
  reference: number;
  referenceSource: "budget" | "horizon" | "largest-estimate";
}

export function criterionKind(c: Pick<Criterion, "kind">): CriterionKind {
  return c.kind ?? "rated";
}

export function isDerived(c: Pick<Criterion, "kind">): boolean {
  return criterionKind(c) !== "rated";
}

/**
 * Point estimate (midpoint) and range of a scenario's cost or duration, or
 * null when it is not estimated. A range with only one end is treated as not
 * estimated: one bound is not an estimate of the value.
 */
export function estimateOf(s: Scenario, kind: DerivedKind): { mid: number; low: number; high: number } | null {
  const r = kind === "cost" ? s.cost : s.time;
  if (r.low == null || r.high == null || !Number.isFinite(r.low) || !Number.isFinite(r.high)) return null;
  const low = Math.max(0, Math.min(r.low, r.high));
  const high = Math.max(0, Math.max(r.low, r.high));
  return { mid: (low + high) / 2, low, high };
}

export function derivedScale(kind: DerivedKind, scenarios: Scenario[], constraints?: Partial<Constraints> | null): DerivedScale | null {
  const stated = kind === "cost" ? constraints?.budget : constraints?.timeHorizonMonths;
  if (stated != null && Number.isFinite(stated) && stated > 0) {
    return { kind, reference: stated, referenceSource: kind === "cost" ? "budget" : "horizon" };
  }
  const largest = Math.max(0, ...scenarios.map((s) => estimateOf(s, kind)?.high ?? 0));
  if (largest > 0) return { kind, reference: largest, referenceSource: "largest-estimate" };
  return null;
}

export function derivedRating(value: number, scale: DerivedScale): number {
  const r = 10 * (1 - Math.max(0, value) / (2 * scale.reference));
  return r < 0 ? 0 : r > 10 ? 10 : r;
}

/** Rating points per unit of cost/duration (negative: more is worse), ignoring clipping. */
export function derivedSlope(scale: DerivedScale): number {
  return -10 / (2 * scale.reference);
}

export function describeScale(scale: DerivedScale, currency = "USD"): string {
  const ref = scale.kind === "cost" ? formatMoney(scale.reference, currency) : `${round1(scale.reference)} months`;
  const double = scale.kind === "cost" ? formatMoney(scale.reference * 2, currency) : `${round1(scale.reference * 2)} months`;
  const zero = scale.kind === "cost" ? formatMoney(0, currency) : "0 months";
  const basis =
    scale.referenceSource === "budget"
      ? "your budget"
      : scale.referenceSource === "horizon"
        ? "your time horizon"
        : `the largest ${scale.kind === "cost" ? "cost" : "duration"} estimate (no ${scale.kind === "cost" ? "budget" : "time horizon"} was given)`;
  return `${zero} rates 10, ${ref} (${basis}) rates 5, and ${double} or more rates 0.`;
}

function round1(x: number): number {
  return Math.round(x * 10) / 10;
}

/** Default definitions for the opt-in criteria. */
export const DERIVED_CRITERIA: Record<DerivedKind, { name: string; description: string }> = {
  cost: { name: "Cost", description: "Derived from each scenario's cost estimate: lower cost rates higher." },
  time: { name: "Duration", description: "Derived from each scenario's duration estimate: shorter rates higher." },
};
