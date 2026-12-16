/** One forecast period: the value and its prediction intervals (any may be missing). */
export interface IntervalPoint {
  mean: number | null;
  lower_80?: number | null;
  upper_80?: number | null;
  lower_95?: number | null;
  upper_95?: number | null;
}

export interface ForecastAxis {
  domain: [number, number];
  ticks: number[];
}

/** Smallest "nice" step (1, 2, 2.5 or 5 × a power of ten) at least `raw`. */
function niceStep(raw: number): number {
  const mag = 10 ** Math.floor(Math.log10(raw));
  return ([1, 2, 2.5, 5, 10].find((m) => m * mag >= raw - 1e-12) ?? 10) * mag;
}

/**
 * Y-axis for a forecast chart: covers the forecast and every interval,
 * padded by 10% of the span, with about five evenly spaced round ticks. A
 * series far from zero fills the plot instead of being squeezed into a thin
 * strip. Never goes below zero for a series that doesn't. Null when there is
 * nothing to plot.
 */
export function forecastAxis(points: IntervalPoint[]): ForecastAxis | null {
  const values = points
    .flatMap((p) => [p.mean, p.lower_80, p.upper_80, p.lower_95, p.upper_95])
    .filter((v): v is number => v != null && Number.isFinite(v));
  if (values.length === 0) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || Math.abs(max) * 0.1 || 1;
  let lo = min - span * 0.1;
  const hi0 = max + span * 0.1;
  if (min >= 0 && lo < 0) lo = 0;
  const step = niceStep((hi0 - lo) / 5);
  lo = Math.floor(lo / step) * step;
  const hi = Math.ceil(hi0 / step) * step;
  const ticks: number[] = [];
  // Rounded to the step's precision so ticks print cleanly (no 10499.999…).
  const decimals = Math.max(0, -Math.floor(Math.log10(step)) + 1);
  for (let t = lo; t <= hi + step / 2; t += step) ticks.push(Number(t.toFixed(decimals)));
  return { domain: [ticks[0], ticks[ticks.length - 1]], ticks };
}
