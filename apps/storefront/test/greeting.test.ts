import { describe, expect, it } from "vitest";
import { greetingPeriod } from "../src/lib/greeting.ts";

describe("greetingPeriod", () => {
  it("follows the Dhaka clock", () => {
    expect(greetingPeriod(new Date("2026-12-05T00:30:00.000Z"))).toBe("morning");
    expect(greetingPeriod(new Date("2026-12-05T08:00:00.000Z"))).toBe("afternoon");
    expect(greetingPeriod(new Date("2026-12-05T12:00:00.000Z"))).toBe("evening");
    expect(greetingPeriod(new Date("2026-12-05T18:30:00.000Z"))).toBe("morning");
  });
});
