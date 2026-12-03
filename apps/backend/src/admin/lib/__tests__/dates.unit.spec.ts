import { shortDate, shortDay } from "../dates";

describe("staff dates (Dhaka time, Latin digits)", () => {
  // 08:05 UTC = 14:05 in Dhaka (UTC+6).
  const iso = "2026-12-03T08:05:00.000Z";

  it("English", () => {
    expect(shortDate(iso)).toBe("3 Dec 2026, 14:05");
    expect(shortDay(iso, "en")).toBe("3 Dec 2026");
  });

  it("বাংলা month name with Latin digits", () => {
    expect(shortDate(iso, "bn")).toBe("3 ডিসেম্বর 2026, 14:05");
    expect(shortDay(iso, "bn")).toBe("3 ডিসেম্বর 2026");
  });

  it("uses the Dhaka day, not UTC", () => {
    expect(shortDay("2026-12-31T19:30:00.000Z", "en")).toBe("1 Jan 2027");
    expect(shortDate("2026-12-31T18:00:00.000Z", "en")).toBe("1 Jan 2027, 00:00");
  });
});
