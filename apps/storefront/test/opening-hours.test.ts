import { describe, expect, it } from "vitest";
import type { OpeningHours } from "../src/lib/data/settings.ts";
import {
  formatClock,
  openingHoursRows,
  rowDays,
  showroomHoursRows,
} from "../src/lib/opening-hours.ts";

const open = (day: OpeningHours["day"], o = "10:00", c = "20:00"): OpeningHours => ({
  day,
  open: o,
  close: c,
  closed: false,
});

describe("openingHoursRows", () => {
  it("joins neighbouring days with the same hours: Sat–Thu, then Friday closed", () => {
    const week = (["sat", "sun", "mon", "tue", "wed", "thu"] as const).map((d) => open(d));
    expect(openingHoursRows([...week, { day: "fri", closed: true }])).toEqual([
      { from: "sat", to: "thu", closed: false, open: "10:00", close: "20:00" },
      { from: "fri", to: "fri", closed: true },
    ]);
  });

  it("puts the days in week order (Saturday first), whatever order they were saved in", () => {
    expect(
      openingHoursRows([{ day: "fri", closed: true }, open("mon"), open("sun"), open("sat")]),
    ).toEqual([
      { from: "sat", to: "mon", closed: false, open: "10:00", close: "20:00" },
      { from: "fri", to: "fri", closed: true },
    ]);
  });

  it("starts a new row when the hours differ", () => {
    expect(openingHoursRows([open("sat"), open("sun"), open("mon", "10:00", "14:00")])).toEqual([
      { from: "sat", to: "sun", closed: false, open: "10:00", close: "20:00" },
      { from: "mon", to: "mon", closed: false, open: "10:00", close: "14:00" },
    ]);
  });

  it("never joins across a day that is missing: Saturday alone stays Saturday", () => {
    expect(openingHoursRows([open("sat"), { day: "fri", closed: true }])).toEqual([
      { from: "sat", to: "sat", closed: false, open: "10:00", close: "20:00" },
      { from: "fri", to: "fri", closed: true },
    ]);
    expect(openingHoursRows([open("sat"), open("mon")])).toEqual([
      { from: "sat", to: "sat", closed: false, open: "10:00", close: "20:00" },
      { from: "mon", to: "mon", closed: false, open: "10:00", close: "20:00" },
    ]);
  });

  it("joins closed days too, and leaves out a day without both times", () => {
    expect(
      openingHoursRows([
        open("sat"),
        { day: "sun", open: "10:00" },
        { day: "thu", closed: true },
        { day: "fri", closed: true },
      ]),
    ).toEqual([
      { from: "sat", to: "sat", closed: false, open: "10:00", close: "20:00" },
      { from: "thu", to: "fri", closed: true },
    ]);
    expect(openingHoursRows([])).toEqual([]);
  });
});

describe("showroom hours text", () => {
  const week = (["sat", "sun", "mon", "tue", "wed", "thu", "fri"] as const).map((d) =>
    open(d, "09:00", "21:00"),
  );

  it("formats a clock time in 12 hours, EN and bn, with Latin digits", () => {
    for (const locale of ["en", "bn"] as const) {
      expect(formatClock("09:00", locale)).toBe("9:00 AM");
      expect(formatClock("21:00", locale)).toBe("9:00 PM");
      expect(formatClock("00:30", locale)).toBe("12:30 AM");
      expect(formatClock("12:00", locale)).toBe("12:00 PM");
    }
    expect(formatClock("soon", "en")).toBe("soon");
  });

  it("a week with the same hours is one row of seven days", () => {
    const rows = openingHoursRows(week);
    expect(rows).toHaveLength(1);
    expect(rowDays(rows[0]!)).toBe(7);
  });

  it("one closed day splits off its own row; the rest stay joined", () => {
    const rows = openingHoursRows(
      week.map((h) => (h.day === "fri" ? { day: "fri" as const, closed: true } : h)),
    );
    expect(rows.map((r) => [r.from, r.to, rowDays(r)])).toEqual([
      ["sat", "thu", 6],
      ["fri", "fri", 1],
    ]);
  });
});

describe("showroomHoursRows", () => {
  const all = ["sat", "sun", "mon", "tue", "wed", "thu", "fri"] as const;
  const days = (closed: readonly string[] = []) =>
    all.map((d) =>
      closed.includes(d) ? { day: d, closed: true } : open(d, "09:00", "21:00"),
    ) as OpeningHours[];

  it("every day the same: one row of seven days", () => {
    const rows = showroomHoursRows(days());
    expect(rows).toHaveLength(1);
    expect(rowDays(rows[0]!)).toBe(7);
    expect(rows[0]!.except).toBeUndefined();
  });

  it("the Arvex pattern, open every day but Sunday: 'every day except Sunday' + Sunday closed", () => {
    expect(showroomHoursRows(days(["sun"]))).toEqual([
      { from: "sat", to: "fri", closed: false, open: "09:00", close: "21:00", except: "sun" },
      { from: "sun", to: "sun", closed: true },
    ]);
  });

  it("one day with other hours instead of closed gets its own hours row", () => {
    const week = days().map((h) => (h.day === "fri" ? open("fri", "15:00", "21:00") : h));
    expect(showroomHoursRows(week)).toEqual([
      { from: "sat", to: "fri", closed: false, open: "09:00", close: "21:00", except: "fri" },
      { from: "fri", to: "fri", closed: false, open: "15:00", close: "21:00" },
    ]);
  });

  it("the TMEBD pattern, a short Thursday and Friday closed: contiguous ranges", () => {
    const week = days(["fri"]).map((h) => (h.day === "thu" ? open("thu", "09:00", "14:00") : h));
    expect(showroomHoursRows(week).map((r) => [r.from, r.to, r.closed, r.except])).toEqual([
      ["sat", "wed", false, undefined],
      ["thu", "thu", false, undefined],
      ["fri", "fri", true, undefined],
    ]);
  });

  it("closed only on Saturday: 'every day except Saturday', rows with distinct keys", () => {
    const rows = showroomHoursRows(days(["sat"]));
    expect(rows.map((r) => [r.from, r.to, r.closed, r.except])).toEqual([
      ["sat", "fri", false, "sat"],
      ["sat", "sat", true, undefined],
    ]);
    expect(new Set(rows.map((r) => `${r.from}-${r.to}`)).size).toBe(rows.length);
  });

  it("two closed days is not 'except': ranges again", () => {
    const rows = showroomHoursRows(days(["fri", "sun"]));
    expect(rows.some((r) => r.except)).toBe(false);
    expect(rows.map((r) => [r.from, r.to])).toEqual([
      ["sat", "sat"],
      ["sun", "sun"],
      ["mon", "thu"],
      ["fri", "fri"],
    ]);
  });

  it("a week with a missing day falls back to the ranges", () => {
    expect(
      showroomHoursRows(days(["sun"]).filter((h) => h.day !== "tue")).some((r) => r.except),
    ).toBe(false);
  });
});
