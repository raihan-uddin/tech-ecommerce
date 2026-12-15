import type { BuildResult, Check } from "@technova/clients/builder";
import { describe, expect, it } from "vitest";
import {
  applyFix,
  budgetStatus,
  customerChecks,
  decodeState,
  DEFAULT_SPOTS,
  DEFAULT_STATE,
  encodeState,
  parseState,
  seenPrices,
  spotCounts,
} from "../src/lib/builder/state.ts";
import { builderUrls } from "../src/lib/sitemap.ts";

const msg = (en: string) => ({ en, bn: "" });

describe("package builder state", () => {
  it("counts spots indoors and outdoors, plus extra places", () => {
    expect(spotCounts(DEFAULT_SPOTS)).toEqual({ indoor: 1, outdoor: 3, total: 4 });
    expect(spotCounts(["kitchen"], { indoor: 2, outdoor: 1 })).toEqual({
      indoor: 3,
      outdoor: 1,
      total: 4,
    });
  });

  it("round-trips a state through the ?p= value, Bangla-safe", () => {
    const state = {
      answers: {
        place: "shop" as const,
        cameras: { indoor: 3, outdoor: 1 },
        system: "ip" as const,
      },
      picks: { recorder: { variant_id: "variant_01ABC", quantity: 1 } },
      step: 4,
    };
    const p = encodeState(state);
    expect(p).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeState(p)).toEqual(state);
  });

  it("ignores junk, oversize and hand-edited links", () => {
    expect(decodeState(null)).toEqual(DEFAULT_STATE);
    expect(decodeState("%%%")).toEqual(DEFAULT_STATE);
    expect(decodeState("a".repeat(5000))).toEqual(DEFAULT_STATE);
    const odd = parseState({
      answers: { place: "moon", cameras: { indoor: 60, outdoor: 10 }, system: "laser" },
      picks: {
        recorder: { variant_id: "x'; drop", quantity: 1 },
        disk: { variant_id: "d1", quantity: 0 },
      },
      step: 99,
    });
    expect(odd).toEqual({
      answers: { place: "home", cameras: DEFAULT_STATE.answers.cameras },
      picks: {},
      step: 1,
    });
  });

  it("compares the total with the budget only when one is chosen", () => {
    expect(budgetStatus(19_000, 20_000)).toBe("within");
    expect(budgetStatus(21_000, 20_000)).toBe("over");
    expect(budgetStatus(99_000, null)).toBe("none");
  });

  it("never shows the margin check; problems come first", () => {
    const checks: Check[] = [
      { id: "recorder_channels", level: "ok", message: msg("ok") },
      { id: "margin", level: "warn", message: msg("staff only") },
      { id: "stock", level: "warn", message: msg("short") },
      { id: "balun", level: "block", message: msg("no ports") },
    ];
    expect(customerChecks(checks).map((c) => c.id)).toEqual([
      "balun",
      "stock",
      "recorder_channels",
    ]);
  });

  it("sends back the unit prices it showed", () => {
    expect(seenPrices(null)).toBeUndefined();
    const result = {
      lines: [
        { variant_id: "v1", unit_price: 2500 },
        { variant_id: "v2", unit_price: 9000 },
      ],
    } as unknown as BuildResult;
    expect(seenPrices(result)).toEqual({ v1: 2500, v2: 9000 });
  });

  it("applies a one-tap fix to the recorder, disk or PoE switch pick", () => {
    const fix = {
      role: "recorder" as const,
      variant_id: "nvr8",
      title: "8-ch",
      price_difference: 1200,
      label: msg("Switch"),
    };
    expect(applyFix({}, fix)).toEqual({ recorder: { variant_id: "nvr8", quantity: 1 } });
    expect(applyFix({}, { ...fix, role: "cable" })).toEqual({});
  });
});

describe("builderUrls (sitemap)", () => {
  it("lists the hub in both locales only while the builder is on", () => {
    expect(builderUrls("https://shop.test", ["en", "bn"], false)).toEqual([]);
    expect(builderUrls("https://shop.test", ["en", "bn"], true).map((u) => u.loc)).toEqual([
      "https://shop.test/package-builder",
      "https://shop.test/bn/package-builder",
    ]);
  });
});
