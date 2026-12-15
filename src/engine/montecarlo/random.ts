/**
 * Seeded randomness and probability distributions.
 *
 * mulberry32 is a small, fast 32-bit PRNG with good statistical quality for
 * simulation work (not cryptography). The same seed always yields the same
 * sequence, which makes every Monte Carlo run reproducible.
 */
import type { Distribution } from "../../types/domain";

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

function clampOptional(x: number, min: number | null, max: number | null): number {
  if (min != null && x < min) return min;
  if (max != null && x > max) return max;
  return x;
}

/** Draw one value from a distribution. Normal draws are clamped to optional bounds. */
export function sample(dist: Distribution, rng: Rng): number {
  switch (dist.kind) {
    case "fixed":
      return dist.value;
    case "uniform":
      return dist.min + (dist.max - dist.min) * rng.next();
    case "normal":
      return clampOptional(dist.mean + dist.sd * rng.normal(), dist.min, dist.max);
    case "triangular":
      return triangularInverse(dist.min, dist.mode, dist.max, rng.next());
  }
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
      return clampOptional(dist.mean + dist.sd * normalInverse(p), dist.min, dist.max);
  }
}

/** Analytic mean (normal ignores clamping). */
export function mean(dist: Distribution): number {
  switch (dist.kind) {
    case "fixed":
      return dist.value;
    case "uniform":
      return (dist.min + dist.max) / 2;
    case "triangular":
      return (dist.min + dist.mode + dist.max) / 3;
    case "normal":
      return dist.mean;
  }
}

/** Analytic variance (normal ignores clamping). */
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
    case "normal":
      return dist.sd * dist.sd;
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
  }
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
      return `Normal μ ${n(dist.mean)}, σ ${n(dist.sd)}${dist.min != null || dist.max != null ? ` (bounded ${dist.min != null ? n(dist.min) : "−∞"}–${dist.max != null ? n(dist.max) : "∞"})` : ""}`;
  }
}
