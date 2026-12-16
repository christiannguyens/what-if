import { describe, expect, it } from "vitest";
import { forecastAxis } from "./forecastAxis";

const evenlySpaced = (ticks: number[]) => ticks.every((t, i) => i === 0 || Math.abs(t - ticks[i - 1] - (ticks[1] - ticks[0])) < 1e-9);

describe("forecastAxis", () => {
  it("fits a series far from zero instead of starting at 0, with even round ticks", () => {
    const axis = forecastAxis([
      { mean: 10577, lower_80: 10175, upper_80: 10979, lower_95: 10086, upper_95: 11068 },
      { mean: 12500, lower_80: 10800, upper_80: 13400, lower_95: 10300, upper_95: 14100 },
    ])!;
    const [lo, hi] = axis.domain;
    expect(lo).toBeGreaterThanOrEqual(9000);
    expect(lo).toBeLessThanOrEqual(10086);
    expect(hi).toBeGreaterThanOrEqual(14100);
    expect((14100 - 10086) / (hi - lo)).toBeGreaterThan(0.6);
    expect(evenlySpaced(axis.ticks)).toBe(true);
    expect(axis.ticks.length).toBeGreaterThanOrEqual(4);
    expect(axis.ticks.length).toBeLessThanOrEqual(8);
    expect(axis.ticks[0]).toBe(lo);
    expect(axis.ticks.at(-1)).toBe(hi);
  });

  it("never goes below zero for a non-negative series, but follows a negative one", () => {
    expect(forecastAxis([{ mean: 2, lower_95: 0, upper_95: 5 }])!.domain[0]).toBe(0);
    expect(forecastAxis([{ mean: -2, lower_95: -6, upper_95: 1 }])!.domain[0]).toBeLessThan(-6);
  });

  it("prints small steps cleanly", () => {
    const { ticks } = forecastAxis([{ mean: 0.31, lower_95: 0.3, upper_95: 0.33 }])!;
    expect(evenlySpaced(ticks)).toBe(true);
    for (const t of ticks) expect(String(t).length).toBeLessThan(7);
  });

  it("handles a flat series and missing values", () => {
    const { domain } = forecastAxis([{ mean: 500 }, { mean: 500, lower_80: null }])!;
    expect(domain[0]).toBeLessThan(500);
    expect(domain[1]).toBeGreaterThan(500);
    expect(forecastAxis([{ mean: null }])).toBeNull();
  });
});
