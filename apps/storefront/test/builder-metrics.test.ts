import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { builderMetric } from "../src/lib/builder/metrics.ts";

// The shop's own anonymous builder counter (issue 569): a fixed list of events, each sent once
// per page load, with nothing read from or written to the browser.

describe("builderMetric", () => {
  it("passes only a builder and an event from the list", () => {
    expect(builderMetric("cctv", "start")).toEqual({ kind: "cctv", event: "start" });
    expect(builderMetric("cctv", "step_7")).toEqual({ kind: "cctv", event: "step_7" });
    expect(builderMetric("quick_quote", "complete")).toEqual({
      kind: "quick_quote",
      event: "complete",
    });
    for (const [kind, event] of [
      ["cctv", "step_1"],
      ["cctv", "step_8"],
      ["cctv", "complete"],
      ["quick_quote", "step_2"],
      ["pc", "start"],
      ["cctv", "<script>"],
      ["cctv", 2],
      [undefined, undefined],
    ]) {
      expect([kind, event, builderMetric(kind, event)]).toEqual([kind, event, null]);
    }
  });
});

describe("the counter's ping", () => {
  const beacon = vi.fn<(url: string, body: Blob) => boolean>(() => true);
  const fetched = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async () => new Response(null),
  );
  const storage = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() };
  const doc = { cookie: "" };
  const cookie = vi.spyOn(doc, "cookie", "set");

  beforeEach(() => {
    vi.clearAllMocks();
    beacon.mockReturnValue(true);
    vi.stubGlobal("navigator", { sendBeacon: beacon });
    vi.stubGlobal("fetch", fetched);
    vi.stubGlobal("document", doc);
    vi.stubGlobal("window", {
      location: { pathname: "/package-builder/cctv" },
      localStorage: storage,
      sessionStorage: storage,
    });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("sessionStorage", storage);
    vi.resetModules();
  });
  afterEach(() => vi.unstubAllGlobals());

  const load = () => import("../src/components/analytics/builder-events.ts");
  const bodies = () => Promise.all(beacon.mock.calls.map(([, blob]) => blob.text()));

  it("fires once per page load and key, at the GA4 moments, and stores nothing", async () => {
    const e = await load();
    e.trackBuilderStart("cctv");
    e.trackBuilderStart("cctv");
    e.trackBuilderStep(2);
    e.trackBuilderStep(3);
    e.trackBuilderStep(2); // back and forward again
    e.trackBuilderStep(1); // step 1 is the start, not a key
    e.trackBuilderStep(7);
    e.trackQuotePdf(100);
    e.trackQuotePdf(100);
    e.trackBuilderStart("quick_quote");
    e.trackQuickQuoteComplete(100, 4);
    e.trackQuickQuoteComplete(100, 4);
    expect(beacon.mock.calls.every(([url]) => url === "/api/builder/metrics")).toBe(true);
    expect((await bodies()).map((b) => JSON.parse(b))).toEqual([
      { kind: "cctv", event: "start" },
      { kind: "cctv", event: "step_2" },
      { kind: "cctv", event: "step_3" },
      { kind: "cctv", event: "step_7" },
      { kind: "cctv", event: "quote_pdf" },
      { kind: "quick_quote", event: "start" },
      { kind: "quick_quote", event: "complete" },
    ]);
    expect(fetched).not.toHaveBeenCalled();
    // No consent was given: the only storage call is the GA4 code reading the consent choice.
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.removeItem).not.toHaveBeenCalled();
    expect(storage.getItem.mock.calls.every(([k]) => k === "tn_consent")).toBe(true);
    expect(cookie).not.toHaveBeenCalled();
  });

  it("a new page load counts again (nothing was kept)", async () => {
    (await load()).trackBuilderStart("cctv");
    vi.resetModules();
    (await load()).trackBuilderStart("cctv");
    expect(beacon).toHaveBeenCalledTimes(2);
  });

  it("falls back to a keepalive fetch, and a failing ping never throws", async () => {
    beacon.mockReturnValue(false);
    const { countBuilder } = await import("../src/components/analytics/builder-metrics.ts");
    countBuilder("cctv", "start");
    expect(fetched).toHaveBeenCalledWith(
      "/api/builder/metrics",
      expect.objectContaining({
        method: "POST",
        keepalive: true,
        body: JSON.stringify({ kind: "cctv", event: "start" }),
      }),
    );
    beacon.mockImplementation(() => {
      throw new Error("blocked");
    });
    fetched.mockRejectedValueOnce(new Error("offline"));
    expect(() => countBuilder("cctv", "step_2")).not.toThrow();
    fetched.mockImplementationOnce(() => {
      throw new Error("no fetch");
    });
    expect(() => countBuilder("cctv", "step_3")).not.toThrow();
  });
});
