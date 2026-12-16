/**
 * Seeded randomness and probability distributions.
 *
 * mulberry32 is a small, fast 32-bit PRNG with good statistical quality for
 * simulation work (not cryptography). The same seed always yields the same
 * sequence, which makes every Monte Carlo run reproducible.
 */
import type { Distribution } from "../../types/domain";

/**
 * Derives a 32-bit seed for one named stream from the run's seed.
 * Each Monte Carlo variable draws from its own stream, so changing one
 * input (or adding one) leaves every other variable's draws unchanged and
 * before/after comparisons differ only where the inputs differ.
 * The run seed is hashed as text, so large or negative seeds do not wrap
 * onto each other the way `seed >>> 0` would.
 */
export function streamSeed(seed: number, stream: string): number {
  const text = `${Math.trunc(seed)}|${stream}`;
  // FNV-1a over UTF-16 code units, then the murmur3 finalizer to spread the bits.
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

export class Rng {
  private state: number;
  private spare: number | null = null;

  constructor(seed: number) {
    // Normalize any number (including negatives/floats) to an unsigned 32-bit state.
    this.state = (Math.floor(seed) >>> 0) || 0x9e3779b9;
  }

  /** Uniform in [0, 1). */
  next(): number {
    let t = (this.state = (this.state + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Standard normal via Box–Muller (polar form), caching the second value. */
  normal(): number {
    if (this.spare !== null) {
      const v = this.spare;
      this.spare = null;
      return v;
    }
    let u: number;
    let v: number;
    let s: number;
    do {
      u = this.next() * 2 - 1;
      v = this.next() * 2 - 1;
      s = u * u + v * v;
    } while (s >= 1 || s === 0);
    const m = Math.sqrt((-2 * Math.log(s)) / s);
    this.spare = v * m;
    return u * m;
  }
}

/**
 * Standard normal CDF via the complementary error function (Numerical
 * Recipes erfc approximation, |relative error| < 1.2e-7).
 */
export function normalCdf(z: number): number {
  if (z === Infinity) return 1;
  if (z === -Infinity) return 0;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.5 * x);
  const erfc =
    t *
    Math.exp(
      -x * x -
        1.26551223 +
        t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return z >= 0 ? 1 - erfc / 2 : erfc / 2;
}

/** Standard normal density. */
export function normalPdf(z: number): number {
  return Number.isFinite(z) ? Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI) : 0;
}

/** CDF positions of a bounded normal's limits: [Φ(α), Φ(β)]. */
function truncation(dist: Extract<Distribution, { kind: "normal" }>): { lo: number; hi: number; alpha: number; beta: number } {
  const alpha = dist.min == null || dist.sd <= 0 ? -Infinity : (dist.min - dist.mean) / dist.sd;
  const beta = dist.max == null || dist.sd <= 0 ? Infinity : (dist.max - dist.mean) / dist.sd;
  return { lo: normalCdf(alpha), hi: normalCdf(beta), alpha, beta };
}

/** A normal whose bounds leave (almost) no probability mass: fall back to the nearest bound. */
function degenerateNormal(dist: Extract<Distribution, { kind: "normal" }>): number | null {
  if (dist.sd <= 0) {
    let x = dist.mean;
    if (dist.min != null && x < dist.min) x = dist.min;
    if (dist.max != null && x > dist.max) x = dist.max;
    return x;
  }
  const { lo, hi } = truncation(dist);
  if (hi - lo > 1e-12) return null;
  if (dist.max != null && dist.mean > dist.max) return dist.max;
  if (dist.min != null) return dist.min;
  return dist.mean;
}

/**
 * Draw one value from a distribution. A bounded normal is *truncated* (drawn
 * from the normal conditioned on lying within the bounds, by inverse CDF),
 * not clipped, so no probability piles up on the bounds.
 */
export function sample(dist: Distribution, rng: Rng): number {
  switch (dist.kind) {
    case "fixed":
      return dist.value;
    case "uniform":
      return dist.min + (dist.max - dist.min) * rng.next();
    case "normal": {
      if (dist.min == null && dist.max == null) return dist.mean + dist.sd * rng.normal();
      return truncatedNormalQuantile(dist, rng.next());
    }
    case "triangular":
      return triangularInverse(dist.min, dist.mode, dist.max, rng.next());
    case "quantiles":
      return knotInverse(quantileKnots(dist), rng.next());
  }
}

type Knot = [p: number, value: number];

/**
 * The piecewise-linear inverse CDF of a percentile distribution, as knots from
 * p = 0 to p = 1. Points are sorted, made non-decreasing and kept within the
 * bounds; the outer segments' slopes continue into the tails, and where a tail
 * reaches a bound an extra knot holds it there, so the line stays exact.
 */
export function quantileKnots(dist: Extract<Distribution, { kind: "quantiles" }>): Knot[] {
  const lo = dist.min ?? -Infinity;
  const hi = dist.max ?? Infinity;
  const clampV = (v: number) => Math.min(hi, Math.max(lo, v));
  const pts = dist.points
    .filter((q) => Number.isFinite(q.p) && Number.isFinite(q.value) && q.p > 0 && q.p < 1)
    .sort((a, b) => a.p - b.p)
    .filter((q, i, arr) => i === 0 || q.p > arr[i - 1].p);
  if (pts.length === 0) {
    const v = clampV(0);
    return [[0, v], [1, v]];
  }
  const inner: Knot[] = [];
  let run = -Infinity;
  for (const q of pts) {
    run = Math.max(run, clampV(q.value));
    inner.push([q.p, run]);
  }
  const slope = (a: Knot, b: Knot) => (b[1] - a[1]) / (b[0] - a[0]);
  const s0 = inner.length > 1 ? slope(inner[0], inner[1]) : 0;
  const s1 = inner.length > 1 ? slope(inner[inner.length - 2], inner[inner.length - 1]) : 0;
  const [p0, v0] = inner[0];
  const [pn, vn] = inner[inner.length - 1];
  const head: Knot[] = [];
  const start = v0 - s0 * p0;
  if (start < lo) head.push([0, lo], [p0 - (v0 - lo) / s0, lo]);
  else head.push([0, start]);
  const tail: Knot[] = [];
  const end = vn + s1 * (1 - pn);
  if (end > hi) tail.push([pn + (hi - vn) / s1, hi], [1, hi]);
  else tail.push([1, end]);
  return [...head, ...inner, ...tail];
}

function knotInverse(knots: Knot[], p: number): number {
  const u = Math.min(1, Math.max(0, p));
  for (let i = 1; i < knots.length; i++) {
    const [pa, va] = knots[i - 1];
    const [pb, vb] = knots[i];
    if (u <= pb) return pb > pa ? va + ((vb - va) * (u - pa)) / (pb - pa) : vb;
  }
  return knots[knots.length - 1][1];
}

function truncatedNormalQuantile(dist: Extract<Distribution, { kind: "normal" }>, p: number): number {
  const fixed = degenerateNormal(dist);
  if (fixed != null) return fixed;
  const { lo, hi } = truncation(dist);
  // Keep u strictly inside (lo, hi) so the inverse never returns ±∞.
  const u = lo + (hi - lo) * Math.min(1 - 1e-12, Math.max(1e-12, p));
  let x = dist.mean + dist.sd * normalInverse(u);
  if (dist.min != null && x < dist.min) x = dist.min;
  if (dist.max != null && x > dist.max) x = dist.max;
  return x;
}

function triangularInverse(a: number, c: number, b: number, u: number): number {
  if (b <= a) return a;
  const fc = (c - a) / (b - a);
  return u < fc ? a + Math.sqrt(u * (b - a) * (c - a)) : b - Math.sqrt((1 - u) * (b - a) * (b - c));
}

/** Inverse CDF (quantile function) for p in (0, 1). */
export function quantile(dist: Distribution, p: number): number {
  switch (dist.kind) {
    case "fixed":
      return dist.value;
    case "uniform":
      return dist.min + (dist.max - dist.min) * p;
    case "triangular":
      return triangularInverse(dist.min, dist.mode, dist.max, p);
    case "normal":
      if (dist.min == null && dist.max == null) return dist.mean + dist.sd * normalInverse(p);
      return truncatedNormalQuantile(dist, p);
    case "quantiles":
      return knotInverse(quantileKnots(dist), p);
  }
}

/** Analytic mean (bounded normals use the truncated-normal formula). */
export function mean(dist: Distribution): number {
  switch (dist.kind) {
    case "fixed":
      return dist.value;
    case "uniform":
      return (dist.min + dist.max) / 2;
    case "triangular":
      return (dist.min + dist.mode + dist.max) / 3;
    case "normal": {
      const fixed = degenerateNormal(dist);
      if (fixed != null) return fixed;
      if (dist.min == null && dist.max == null) return dist.mean;
      const { lo, hi, alpha, beta } = truncation(dist);
      return dist.mean + (dist.sd * (normalPdf(alpha) - normalPdf(beta))) / (hi - lo);
    }
    case "quantiles": {
      // E[X] = ∫₀¹ Q(p) dp, exact for a piecewise-linear Q.
      const k = quantileKnots(dist);
      let m = 0;
      for (let i = 1; i < k.length; i++) m += ((k[i][0] - k[i - 1][0]) * (k[i - 1][1] + k[i][1])) / 2;
      return m;
    }
  }
}

/** Analytic variance (bounded normals use the truncated-normal formula). */
export function variance(dist: Distribution): number {
  switch (dist.kind) {
    case "fixed":
      return 0;
    case "uniform":
      return (dist.max - dist.min) ** 2 / 12;
    case "triangular": {
      const { min: a, mode: c, max: b } = dist;
      return (a * a + b * b + c * c - a * b - a * c - b * c) / 18;
    }
    case "normal": {
      if (degenerateNormal(dist) != null) return 0;
      if (dist.min == null && dist.max == null) return dist.sd * dist.sd;
      const { lo, hi, alpha, beta } = truncation(dist);
      const z = hi - lo;
      const a = Number.isFinite(alpha) ? alpha * normalPdf(alpha) : 0;
      const b = Number.isFinite(beta) ? beta * normalPdf(beta) : 0;
      const d = (normalPdf(alpha) - normalPdf(beta)) / z;
      return dist.sd * dist.sd * Math.max(0, 1 + (a - b) / z - d * d);
    }
    case "quantiles": {
      // E[X²] = ∫₀¹ Q(p)² dp; over a linear piece that is Δp·(a² + ab + b²)/3.
      const k = quantileKnots(dist);
      let m2 = 0;
      for (let i = 1; i < k.length; i++) {
        const [a, b] = [k[i - 1][1], k[i][1]];
        m2 += ((k[i][0] - k[i - 1][0]) * (a * a + a * b + b * b)) / 3;
      }
      const m = mean(dist);
      return Math.max(0, m2 - m * m);
    }
  }
}

/**
 * Inverse standard normal CDF — Acklam's rational approximation
 * (relative error < 1.15e-9).
 */
export function normalInverse(p: number): number {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const plow = 0.02425;
  const phigh = 1 - plow;
  let q: number;
  let r: number;
  if (p < plow) {
    q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p <= phigh) {
    q = p - 0.5;
    r = q * q;
    return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  q = Math.sqrt(-2 * Math.log(1 - p));
  return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
}

/** Validate and repair a distribution so sampling can never produce NaN. */
export function sanitizeDistribution(dist: Distribution): Distribution {
  const f = (n: number, fallback = 0) => (Number.isFinite(n) ? n : fallback);
  switch (dist.kind) {
    case "fixed":
      return { kind: "fixed", value: f(dist.value) };
    case "uniform": {
      const a = f(dist.min);
      const b = f(dist.max, a);
      return { kind: "uniform", min: Math.min(a, b), max: Math.max(a, b) };
    }
    case "triangular": {
      const vals = [f(dist.min), f(dist.mode), f(dist.max)];
      const lo = Math.min(...vals);
      const hi = Math.max(...vals);
      return { kind: "triangular", min: lo, mode: Math.min(hi, Math.max(lo, f(dist.mode, lo))), max: hi };
    }
    case "normal":
      return {
        kind: "normal",
        mean: f(dist.mean),
        sd: Math.max(0, f(dist.sd)),
        min: dist.min == null || !Number.isFinite(dist.min) ? null : dist.min,
        max: dist.max == null || !Number.isFinite(dist.max) ? null : dist.max,
      };
    case "quantiles": {
      const min = dist.min == null || !Number.isFinite(dist.min) ? null : dist.min;
      const max = dist.max == null || !Number.isFinite(dist.max) ? null : dist.max;
      const points = (Array.isArray(dist.points) ? dist.points : [])
        .filter((q) => q && Number.isFinite(q.p) && Number.isFinite(q.value) && q.p > 0 && q.p < 1)
        .map((q) => ({ p: q.p, value: q.value }))
        .sort((a, b) => a.p - b.p);
      if (points.length === 0) return { kind: "fixed", value: 0 };
      return { kind: "quantiles", points, min: min != null && max != null && min > max ? max : min, max };
    }
  }
}

/** "P10" for 0.1, "P2.5" for 0.025. */
export function percentileLabel(p: number): string {
  return `P${Number((p * 100).toFixed(1))}`;
}

export function describeDistribution(dist: Distribution, digits = 1): string {
  const n = (x: number) => x.toFixed(digits);
  switch (dist.kind) {
    case "fixed":
      return `Fixed at ${n(dist.value)}`;
    case "uniform":
      return `Uniform ${n(dist.min)}–${n(dist.max)}`;
    case "triangular":
      return `Triangular ${n(dist.min)} / ${n(dist.mode)} / ${n(dist.max)}`;
    case "normal":
      return `Normal μ ${n(dist.mean)}, σ ${n(dist.sd)}${dist.min != null || dist.max != null ? ` (truncated to ${dist.min != null ? n(dist.min) : "−∞"}–${dist.max != null ? n(dist.max) : "∞"})` : ""}`;
    case "quantiles":
    {
      const [a, b] = [dist.points[0], dist.points[dist.points.length - 1]];
      if (!a) return "Percentiles (none given)";
      return a === b ? `Percentiles ${percentileLabel(a.p)} ${n(a.value)}` : `Percentiles ${percentileLabel(a.p)}–${percentileLabel(b.p)} ${n(a.value)}–${n(b.value)}`;
    }
  }
}
