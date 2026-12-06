import { describe, expect, it } from "vitest";
import {
  PRICES_UPDATED_MAX_DAYS,
  categoryNote,
  pricesUpdatedBucket,
  type CategoryRecord,
} from "../src/lib/catalog/categories.ts";

const makeCategory = (metadata: Record<string, unknown> | null): CategoryRecord => ({
  id: "pcat_test",
  name: "Test",
  handle: "test",
  parent_category_id: null,
  metadata,
});

describe("categoryNote (issue 976)", () => {
  it("reads only the requested language and never falls back to the other", () => {
    const both = makeCategory({ note: "  English note  ", note_bn: "বাংলা নোট" });
    expect(categoryNote(both, "en")).toBe("English note");
    expect(categoryNote(both, "bn")).toBe("বাংলা নোট");

    const enOnly = makeCategory({ note: "Only English" });
    expect(categoryNote(enOnly, "en")).toBe("Only English");
    expect(categoryNote(enOnly, "bn")).toBe("");

    const bnOnly = makeCategory({ note_bn: "শুধু বাংলা" });
    expect(categoryNote(bnOnly, "en")).toBe("");
    expect(categoryNote(bnOnly, "bn")).toBe("শুধু বাংলা");
  });

  it("collapses whitespace and ignores missing or non-string metadata", () => {
    expect(categoryNote(makeCategory({ note: "Line 1\n  Line 2" }), "en")).toBe("Line 1 Line 2");
    expect(categoryNote(makeCategory({ note: "   " }), "en")).toBe("");
    expect(categoryNote(makeCategory({ note: 42 }), "en")).toBe("");
    expect(categoryNote(makeCategory(null), "en")).toBe("");
  });
});

describe("pricesUpdatedBucket (issue 976)", () => {
  // 2026-12-06 12:00:00+06:00 (Dhaka midday)
  const now = new Date("2026-12-06T06:00:00.000Z");

  it("returns today, yesterday, and n days up to 30", () => {
    expect(pricesUpdatedBucket("2026-12-06T04:00:00.000Z", now)).toEqual({ kind: "today" });
    expect(pricesUpdatedBucket("2026-12-05T10:00:00.000Z", now)).toEqual({ kind: "yesterday" });
    expect(pricesUpdatedBucket("2026-12-04T10:00:00.000Z", now)).toEqual({ kind: "days", days: 2 });
    expect(pricesUpdatedBucket("2026-12-03T06:00:00.000Z", now)).toEqual({ kind: "days", days: 3 });
    expect(pricesUpdatedBucket("2026-11-06T06:00:00.000Z", now)).toEqual({
      kind: "days",
      days: PRICES_UPDATED_MAX_DAYS,
    });
  });

  it("hides dates older than 30 days, unknown, invalid, or far in the future", () => {
    expect(pricesUpdatedBucket("2026-11-05T06:00:00.000Z", now)).toBeNull();
    expect(pricesUpdatedBucket("2026-09-01T00:00:00.000Z", now)).toBeNull();
    expect(pricesUpdatedBucket(null, now)).toBeNull();
    expect(pricesUpdatedBucket(undefined, now)).toBeNull();
    expect(pricesUpdatedBucket("", now)).toBeNull();
    expect(pricesUpdatedBucket("not-a-date", now)).toBeNull();
    expect(pricesUpdatedBucket("2026-12-08T00:00:00.000Z", now)).toBeNull();
  });

  it("uses Asia/Dhaka calendar days across UTC midnight", () => {
    // 2026-12-06 00:30+06:00 is 2026-12-05 18:30Z; 2026-12-05 23:30+06:00 is 2026-12-05 17:30Z.
    // Same UTC date, different Dhaka calendar day -> yesterday!
    const dhakaEarlyMorning = new Date("2026-12-05T18:30:00.000Z");
    const dhakaLateNightBefore = "2026-12-05T17:30:00.000Z";
    expect(pricesUpdatedBucket(dhakaLateNightBefore, dhakaEarlyMorning)).toEqual({
      kind: "yesterday",
    });
  });
});
