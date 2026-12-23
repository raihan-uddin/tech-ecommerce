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
  afterEach(() => vi.unstubAllGlobals());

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

  it("builder_start is sent once per kind, also after a reload", async () => {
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
});
