import { describe, expect, it } from "vitest";
import { enoughHistory, historyChart, tickLabel } from "../src/lib/catalog/price-history.ts";

// Price history chart (issue 905): only recorded prices, as a step line.
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 12);
const at = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString();
const POINTS = [
  { at: at(200), amount: 3000 },
  { at: at(120), amount: 2900 },
  { at: at(45), amount: 2700 },
  { at: at(9), amount: 2850 },
];

describe("enoughHistory", () => {
  it("needs two recorded prices", () => {
    expect(enoughHistory([])).toBe(false);
    expect(enoughHistory(POINTS.slice(0, 1))).toBe(false);
    expect(enoughHistory(POINTS.slice(0, 2))).toBe(true);
  });
});

describe("historyChart", () => {
  it("90 days: opens with the price that applied then, steps at each change, ends today", () => {
    const chart = historyChart(POINTS, 90, NOW)!;
    expect(chart.from).toBe(NOW - 90 * DAY);
    // 2900 holds from the start to day 45 (x = 50), 2700 to day 81 (x = 90), then 2850.
    expect(chart.ticks).toEqual([3000, 2900, 2800, 2700]);
    expect(chart.path).toBe("M0 33.33H50V100H90V50H100");
    expect(chart.lowest).toEqual({ x: 50, y: 100, amount: 2700, at: NOW - 45 * DAY });
    expect(chart.end).toEqual({ y: 50, amount: 2850 });
  });

  it("30 days: a period with one change", () => {
    const chart = historyChart(POINTS, 30, NOW)!;
    expect(chart.path).toBe("M0 100H70V0H100"); // scale 2700 to 2850
    expect(chart.lowest.amount).toBe(2700);
    expect(chart.end.amount).toBe(2850);
  });

  it("a history younger than the period starts at its first point, not at the left edge", () => {
    const chart = historyChart(POINTS.slice(2), 90, NOW)!;
    expect(chart.path.startsWith("M50 ")).toBe(true);
  });

  it("a flat period still has a scale; nothing recorded gives no chart", () => {
    const flat = historyChart([{ at: at(100), amount: 2850 }], 30, NOW)!;
    expect(flat.path).toMatch(/^M0 [\d.]+H100$/);
    expect(new Set(flat.ticks).size).toBe(4);
    expect(flat.ticks[0]!).toBeGreaterThanOrEqual(2850);
    expect(flat.ticks[3]!).toBeLessThanOrEqual(2850);
    expect(historyChart([], 90, NOW)).toBeNull();
  });

  it("the scale always holds the highest and lowest price", () => {
    const chart = historyChart(
      [
        { at: at(80), amount: 24990 },
        { at: at(40), amount: 23600 },
        { at: at(5), amount: 24450 },
      ],
      90,
      NOW,
    )!;
    expect(chart.ticks[0]!).toBeGreaterThanOrEqual(24990);
    expect(chart.ticks[3]!).toBeLessThanOrEqual(23600);
  });
});

describe("tickLabel", () => {
  it("thousands with one decimal when the steps are hundreds, else the whole number", () => {
    expect(tickLabel(2900, [3000, 2900, 2800, 2700])).toBe("2.9k");
    expect(tickLabel(45, [60, 50, 40, 30])).toBe("45");
    expect(tickLabel(2850, [2860, 2850, 2840, 2830])).toBe("2850");
  });
});
