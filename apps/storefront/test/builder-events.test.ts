import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  builderPackageParams,
  builderStartOnceKey,
  builderStartParams,
  builderStepParams,
  quotePdfParams,
} from "../src/lib/analytics.ts";

// GA4 builder events (issue 569, part C1): names, parameters and the once key.

describe("builder event parameters", () => {
  it("builder_start carries only the kind", () => {
    expect(builderStartParams("cctv")).toEqual({ type: "cctv" });
    expect(builderStartParams("quick_quote")).toEqual({ type: "quick_quote" });
    expect(builderStartOnceKey("cctv", "2026-12-23")).toBe("builder_start:cctv:2026-12-23");
  });

  it("builder_step carries the step number and the type", () => {
    expect(builderStepParams(3)).toEqual({ step: 3, type: "cctv" });
  });

  it("package events carry total, currency and a line count, nothing else", () => {
    const p = builderPackageParams(19630.456, 7);
    expect(p).toEqual({ value: 19630.46, currency: "BDT", item_count: 7 });
    expect(builderPackageParams(Number.NaN, -2)).toEqual({
      value: 0,
      currency: "BDT",
      item_count: 0,
    });
  });

  it("the PDF event carries the total only", () => {
    expect(quotePdfParams(5000)).toEqual({ type: "cctv", value: 5000, currency: "BDT" });
  });
});

describe("builder events through track()", () => {
  const store = new Map<string, string>();
  const gtag = vi.fn();
  const win: Record<string, unknown> = {};

  beforeEach(() => {
    store.clear();
    gtag.mockClear();
    for (const k of Object.keys(win)) delete win[k];
    Object.assign(win, {
      gtag,
      __tnGaReady: true,
      location: { pathname: "/package-builder/cctv" },
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
      },
    });
    vi.stubGlobal("window", win);
    vi.resetModules();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const load = () => import("../src/components/analytics/builder-events.ts");

  it("sends each event under its name", async () => {
    const e = await load();
    e.trackBuilderStep(2);
    e.trackBuilderAddToCart(100, 4);
    e.trackQuotePdf(100);
    e.trackQuickQuoteComplete(100, 4);
    e.trackShareLinkCreate();
    e.trackSiteSurveyRequest();
    expect(gtag.mock.calls.map((c) => c[1])).toEqual([
      "builder_step",
      "builder_add_to_cart",
      "quote_pdf_download",
      "quick_quote_complete",
      "share_link_create",
      "site_survey_request",
    ]);
  });

  it("with analytics consent builder_start is sent once per kind, also after a reload", async () => {
    store.set("tn_consent", "granted");
    const first = await load();
    first.trackBuilderStart("cctv");
    first.trackBuilderStart("cctv");
    first.trackBuilderStart("quick_quote");
    expect(gtag).toHaveBeenCalledTimes(2);
    vi.resetModules();
    const again = await load();
    again.trackBuilderStart("cctv");
    expect(gtag).toHaveBeenCalledTimes(2);
  });

  it("the once key is the Dhaka day, not the UTC day", async () => {
    vi.useFakeTimers();
    // 01:00 on 24 Dec in Dhaka is still 23 Dec in UTC.
    vi.setSystemTime(new Date("2026-12-23T19:00:00Z"));
    store.set("tn_consent", "granted");
    (await load()).trackBuilderStart("cctv");
    expect(JSON.parse(store.get("tn_ga_once")!)).toEqual(["builder_start:cctv:2026-12-24"]);
  });

  // Issue 1597: non-essential storage only after Accept.
  it.each([
    ["no choice yet", null],
    ["analytics rejected", "denied"],
  ])("%s: builder_start is sent but tn_ga_once is not touched", async (_name, choice) => {
    if (choice) store.set("tn_consent", choice);
    store.set("tn_ga_once", '["builder_start:cctv:2000-01-01"]');
    const before = new Map(store);
    const read = vi.spyOn(win.localStorage as Storage, "getItem");
    const first = await load();
    first.trackBuilderStart("cctv");
    first.trackBuilderStart("cctv");
    first.trackBuilderStart("quick_quote");
    // Once per page load and kind, from memory.
    expect(gtag.mock.calls.map((c) => [c[1], c[2]])).toEqual([
      ["builder_start", { type: "cctv" }],
      ["builder_start", { type: "quick_quote" }],
    ]);
    expect(store).toEqual(before);
    expect(read.mock.calls.every(([k]) => k === "tn_consent")).toBe(true);
    // Nothing was kept, so a reload counts as a start again.
    vi.resetModules();
    (await load()).trackBuilderStart("cctv");
    expect(gtag).toHaveBeenCalledTimes(3);
    expect(store).toEqual(before);
  });

  it("accepting later on the same page does not send the start again", async () => {
    const e = await load();
    e.trackBuilderStart("cctv");
    store.set("tn_consent", "granted");
    e.trackBuilderStart("cctv");
    expect(gtag).toHaveBeenCalledTimes(1);
    expect(store.has("tn_ga_once")).toBe(false);
  });
});
