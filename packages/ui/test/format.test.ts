import { describe, expect, it } from "vitest";
import { formatDate, formatNumber, formatPrice, formatShortDate } from "../src/format.ts";

describe("formatPrice", () => {
  it.each([
    [0, "৳0"],
    [85, "৳85"],
    [12500, "৳12,500"],
    [125000, "৳1,25,000"],
    [179300, "৳1,79,300"],
    [10000000, "৳1,00,00,000"],
  ])("%d -> %s", (amount, expected) => {
    expect(formatPrice(amount)).toBe(expected);
  });

  it("drops decimals (BDT has none in the store)", () => {
    expect(formatPrice(1299.6)).toBe("৳1,300");
  });

  it("keeps the sign before ৳", () => {
    expect(formatPrice(-500)).toBe("-৳500");
  });

  it("never emits Bangla digits", () => {
    expect(formatPrice(1234567890)).not.toMatch(/[০-৯]/);
  });
});

describe("formatNumber", () => {
  it("uses lakh/crore grouping", () => {
    expect(formatNumber(100000)).toBe("1,00,000");
  });
});

describe("formatDate", () => {
  const date = "2026-12-09T20:00:00Z"; // 10 Dec in Dhaka (UTC+6)

  it("formats in Dhaka time for EN (en-BD)", () => {
    expect(formatDate(date, "en")).toBe("December 10, 2026");
  });

  it("uses Bangla month names with Latin digits for BN", () => {
    const out = formatDate(date, "bn");
    expect(out).toContain("ডিসেম্বর");
    expect(out).toContain("10");
    expect(out).toContain("2026");
    expect(out).not.toMatch(/[০-৯]/);
  });
});

describe("formatShortDate", () => {
  const date = "2026-12-03T06:00:00Z"; // Thu, 3 Dec in Dhaka

  it("formats short weekday, day and month in EN", () => {
    expect(formatShortDate(date, "en")).toBe("Thu, 3 Dec");
  });

  it("uses Bangla weekday/month with Latin digits for BN", () => {
    const out = formatShortDate(date, "bn");
    expect(out).toContain("3");
    expect(out).not.toMatch(/[০-৯]/);
  });
});
