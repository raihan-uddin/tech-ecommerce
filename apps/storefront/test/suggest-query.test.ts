import { describe, expect, it } from "vitest";
import { normaliseSuggestQuery } from "../src/lib/suggest-query.ts";

describe("normaliseSuggestQuery (issue 1275)", () => {
  it("trims, collapses spaces and lower-cases", () => {
    expect(normaliseSuggestQuery("  Hik   Vision ")).toBe("hik vision");
    expect(normaliseSuggestQuery("DAHUA\t2MP")).toBe("dahua 2mp");
  });
  it("leaves Bangla alone and handles nothing", () => {
    expect(normaliseSuggestQuery("ক্যামেরা")).toBe("ক্যামেরা");
    expect(normaliseSuggestQuery(null)).toBe("");
    expect(normaliseSuggestQuery(undefined)).toBe("");
  });
  it("composes Bangla vowel signs, so both ways of typing are one query (issue 1714)", () => {
    expect(normaliseSuggestQuery("\u0995\u09c7\u09be\u09a1")).toBe("\u0995\u09cb\u09a1");
  });
  it("keeps at most 100 characters", () => {
    expect(normaliseSuggestQuery("a".repeat(150))).toHaveLength(100);
  });
});
