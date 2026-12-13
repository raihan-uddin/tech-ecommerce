import { describe, expect, it } from "vitest";
import type { OpeningHours } from "../src/lib/data/settings.ts";
import { openState, todayLine } from "../src/lib/open-state.ts";

// Sat, Mon-Fri 09:00-21:00; Sunday closed (open daily but one day).
const week: OpeningHours[] = [
  ...(["sat", "mon", "tue", "wed", "thu", "fri"] as const).map((day): OpeningHours => ({
    day,
    open: "09:00",
    close: "21:00",
    closed: false,
  })),
  { day: "sun", closed: true },
];

// Dhaka is UTC+6: 2026-12-12 is a Saturday, 12-13 a Sunday.
const dhaka = (iso: string) => new Date(`${iso}+06:00`);

describe("todayLine", () => {
  it("an open day: today's hours", () => {
    expect(todayLine(week, dhaka("2026-12-12T11:00:00"))).toEqual({
      kind: "hours",
      day: "sat",
      open: "09:00",
      close: "21:00",
    });
  });

  it("Sunday: closed today, opens Monday at 09:00", () => {
    expect(todayLine(week, dhaka("2026-12-13T11:00:00"))).toEqual({
      kind: "closed",
      next: { day: "mon", open: "09:00" },
    });
  });

  it("uses Dhaka time, not the machine's: 23:30 UTC on Saturday is already Sunday there", () => {
    expect(todayLine(week, new Date("2026-12-12T19:30:00Z"))).toMatchObject({ kind: "closed" });
  });

  it("no row for today: nothing to say", () => {
    expect(
      todayLine(
        week.filter((h) => h.day !== "sat"),
        dhaka("2026-12-12T11:00:00"),
      ),
    ).toBeUndefined();
  });

  it("every day closed: closed with no next day", () => {
    expect(todayLine([{ day: "sat", closed: true }], dhaka("2026-12-12T11:00:00"))).toEqual({
      kind: "closed",
    });
  });
});

describe("openState (unchanged by the todayLine refactor)", () => {
  it("open inside the hours, closed outside, closed on a closed day", () => {
    expect(openState(week, dhaka("2026-12-12T11:00:00"))).toEqual({ kind: "open", close: "21:00" });
    expect(openState(week, dhaka("2026-12-12T22:00:00"))).toEqual({ kind: "closed" });
    expect(openState(week, dhaka("2026-12-13T11:00:00"))).toEqual({ kind: "closed" });
  });
});
