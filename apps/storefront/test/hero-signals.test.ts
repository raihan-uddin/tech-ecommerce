import { describe, expect, it } from "vitest";
import { clearHeroSignals, CONSENT_KEY, HERO_SIGNALS_KEY } from "../src/lib/consent.ts";
import { readHeroVisitor, recordHeroVisit } from "../src/lib/hero-signals.ts";

// The hero rules' signals in the browser (issue 139): nothing without consent.

function store(init: Record<string, string> = {}) {
  const data = new Map(Object.entries(init));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}
const DAY1 = Date.parse("2026-12-24T06:00:00Z");
const DAY2 = Date.parse("2026-12-25T06:00:00Z");
const signals = (s: ReturnType<typeof store>) =>
  JSON.parse(s.data.get(HERO_SIGNALS_KEY) ?? "null") as unknown;

describe("hero signals and consent", () => {
  it("without a choice, or after Reject, nothing is stored and the visitor is everyone", () => {
    for (const init of [{}, { [CONSENT_KEY]: "denied" }] as Record<string, string>[]) {
      const s = store(init);
      recordHeroVisit(s, DAY1, ["nvr"]);
      expect(readHeroVisitor(s, DAY1, true)).toEqual({
        segment: "everyone",
        viewedCategories: [],
        bucket: "a",
      });
      expect(s.data.has(HERO_SIGNALS_KEY)).toBe(false);
    }
  });

  it("a visitor who rejects later loses what was stored", () => {
    const s = store({ [CONSENT_KEY]: "granted" });
    recordHeroVisit(s, DAY1, ["nvr"]);
    expect(signals(s)).toEqual({ seen: "2026-12-24", last: "2026-12-24", cats: ["nvr"] });
    s.setItem(CONSENT_KEY, "denied");
    recordHeroVisit(s, DAY1);
    expect(s.data.has(HERO_SIGNALS_KEY)).toBe(false);
    s.setItem(HERO_SIGNALS_KEY, "{}");
    clearHeroSignals(s);
    expect(s.data.has(HERO_SIGNALS_KEY)).toBe(false);
  });

  it("after Accept: new on the first day, returning with the viewed categories from the next", () => {
    const s = store({ [CONSENT_KEY]: "granted" });
    expect(readHeroVisitor(s, DAY1, false).segment).toBe("new");
    // Reading alone stores nothing when there is no A/B pair.
    expect(s.data.has(HERO_SIGNALS_KEY)).toBe(false);
    recordHeroVisit(s, DAY1);
    recordHeroVisit(s, DAY1, ["nvr"]);
    expect(readHeroVisitor(s, DAY1, false).segment).toBe("new");
    expect(readHeroVisitor(s, DAY2, false)).toEqual({
      segment: "returning",
      viewedCategories: ["nvr"],
      bucket: "a",
    });
  });

  it("the A/B half is drawn once, 50/50, and kept", () => {
    const s = store({ [CONSENT_KEY]: "granted" });
    expect(readHeroVisitor(s, DAY1, true, () => 0.7).bucket).toBe("b");
    expect(signals(s)).toEqual({ seen: "2026-12-24", last: "2026-12-24", cats: [], ab: "b" });
    expect(readHeroVisitor(s, DAY2, true, () => 0.1).bucket).toBe("b");
    recordHeroVisit(s, DAY2, ["nvr"]);
    expect(readHeroVisitor(s, DAY2, true, () => 0.1)).toEqual({
      segment: "returning",
      viewedCategories: ["nvr"],
      bucket: "b",
    });
    expect(
      readHeroVisitor(store({ [CONSENT_KEY]: "granted" }), DAY1, true, () => 0.49).bucket,
    ).toBe("a");
  });

  it("90 days without a visit: the record is dropped on read and the visitor is new again", () => {
    const s = store({ [CONSENT_KEY]: "granted" });
    recordHeroVisit(s, DAY1, ["recorder", "nvr"]);
    const later = DAY1 + 91 * 86_400_000;
    expect(readHeroVisitor(s, DAY1 + 90 * 86_400_000, false).segment).toBe("returning");
    expect(readHeroVisitor(s, later, false)).toEqual({
      segment: "new",
      viewedCategories: [],
      bucket: "a",
    });
    expect(s.data.has(HERO_SIGNALS_KEY)).toBe(false);
    // A visit after that starts a new record.
    recordHeroVisit(s, later);
    expect(signals(s)).toMatchObject({ seen: "2027-03-25", cats: [] });
  });

  it("blocked storage: everyone, no error", () => {
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readHeroVisitor(blocked, DAY1, true).segment).toBe("everyone");
    expect(() => recordHeroVisit(blocked, DAY1, ["nvr"])).not.toThrow();
    expect(() => clearHeroSignals(blocked)).not.toThrow();
  });
});
