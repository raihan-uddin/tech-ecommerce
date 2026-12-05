import { describe, expect, it } from "vitest";
import type { OpeningHours } from "../src/lib/data/settings.ts";
import { openingHoursRows } from "../src/lib/opening-hours.ts";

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
