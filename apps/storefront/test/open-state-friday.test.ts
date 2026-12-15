import { describe, expect, it } from "vitest";
import type { OpeningHours } from "../src/lib/data/settings.ts";
import { openState, todayLine } from "../src/lib/open-state.ts";

// QA sweep, #144: the open/closed label around Friday, the Bangladesh weekend. Dhaka is UTC+6.
// 2026-12-11 is a Friday, 12-10 a Thursday, 12-12 a Saturday.
const dhaka = (iso: string) => new Date(`${iso}+06:00`);
const rest = (["sat", "sun", "mon", "tue", "wed", "thu"] as const).map((day): OpeningHours => ({
  day,
  open: "09:00",
  close: "21:00",
  closed: false,
}));

describe("openState on Friday", () => {
  const shortFriday: OpeningHours[] = [
    ...rest,
    { day: "fri", open: "15:00", close: "21:00", closed: false },
  ];
  const closedFriday: OpeningHours[] = [...rest, { day: "fri", closed: true }];

  it("Friday with its own hours: closed before opening, open inside, closed from closing time", () => {
    expect(openState(shortFriday, dhaka("2026-12-11T14:59:00"))).toEqual({ kind: "closed" });
    expect(openState(shortFriday, dhaka("2026-12-11T15:00:00"))).toEqual({
      kind: "open",
      close: "21:00",
    });
    expect(openState(shortFriday, dhaka("2026-12-11T20:59:00"))).toEqual({
      kind: "open",
      close: "21:00",
    });
    expect(openState(shortFriday, dhaka("2026-12-11T21:00:00"))).toEqual({ kind: "closed" });
  });

  it("Friday marked closed: closed all day, and Saturday morning is open again", () => {
    expect(openState(closedFriday, dhaka("2026-12-11T12:00:00"))).toEqual({ kind: "closed" });
    expect(openState(closedFriday, dhaka("2026-12-12T09:30:00"))).toEqual({
      kind: "open",
      close: "21:00",
    });
  });

  it("uses Dhaka's Friday, not the machine's: 19:00 UTC Thursday is 01:00 Friday there", () => {
    // 2026-12-10 19:00 UTC = 2026-12-11 01:00 in Dhaka: Friday, before the 15:00 opening.
    expect(openState(shortFriday, new Date("2026-12-10T19:00:00Z"))).toEqual({ kind: "closed" });
    // 2026-12-11 10:00 UTC = 16:00 in Dhaka: Friday, open.
    expect(openState(shortFriday, new Date("2026-12-11T10:00:00Z"))).toEqual({
      kind: "open",
      close: "21:00",
    });
    // 2026-12-11 18:30 UTC = 00:30 Saturday in Dhaka: Friday's hours no longer apply.
    expect(openState(closedFriday, new Date("2026-12-11T18:30:00Z"))).toEqual({ kind: "closed" });
  });

  it("a missing Friday row is unknown, never a guess", () => {
    expect(openState(rest, dhaka("2026-12-11T12:00:00"))).toEqual({ kind: "unknown" });
  });
});

describe("todayLine on Friday", () => {
  const closedFriday: OpeningHours[] = [...rest, { day: "fri", closed: true }];

  it("a closed Friday says when the shop opens next: Saturday 09:00", () => {
    expect(todayLine(closedFriday, dhaka("2026-12-11T12:00:00"))).toEqual({
      kind: "closed",
      next: { day: "sat", open: "09:00" },
    });
  });

  it("an open Friday shows its hours", () => {
    const shortFriday: OpeningHours[] = [
      ...rest,
      { day: "fri", open: "15:00", close: "21:00", closed: false },
    ];
    expect(todayLine(shortFriday, dhaka("2026-12-11T16:00:00"))).toEqual({
      kind: "hours",
      day: "fri",
      open: "15:00",
      close: "21:00",
    });
  });
});
