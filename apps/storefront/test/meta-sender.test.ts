import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendPageView, startMeta, stopMeta, trackMeta } from "../src/components/analytics/meta.ts";
import { MARKETING_KEY } from "../src/lib/meta-pixel.ts";

// What leaves the browser (issue 558): `fbq` and the relay are recorded, nothing is requested.

const ID = "123456789012345";
const PURCHASE = { transaction_id: "1042", value: 12100, items: [{ item_id: "prod_1" }] };
const ADD = { value: 3200, items: [{ item_id: "prod_1", quantity: 1 }] };
let fbq: ReturnType<typeof vi.fn>;
let relayed: Record<string, unknown>[];
let store: Map<string, string>;

const go = (path: string) => {
  const url = new URL(path, "https://shop.test");
  window.location = { href: url.href, pathname: url.pathname } as never;
};

beforeEach(() => {
  // Meta's script is running (`callMethod`); test/meta-loader.test.ts covers one that is late.
  fbq = Object.assign(vi.fn(), { callMethod: () => {} });
  relayed = [];
  store = new Map([
    [MARKETING_KEY, "granted"],
    ["tn_consent", "granted"],
  ]);
  vi.stubGlobal("window", {
    fbq,
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    },
  });
  vi.stubGlobal("document", { referrer: "" });
  vi.stubGlobal("navigator", {});
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_: string, init: RequestInit) => {
      relayed.push(JSON.parse(String(init.body)));
      return new Response(null, { status: 204 });
    }),
  );
  go("/hikvision-2mp");
});
afterEach(() => vi.unstubAllGlobals());

describe("the Meta sender", () => {
  it("the pixel and the relay carry the same event id, so Meta counts one", () => {
    startMeta(true);
    trackMeta("add_to_cart", ADD);
    trackMeta("purchase", PURCHASE);
    const ids = fbq.mock.calls.map((c) => (c[3] as { eventID: string }).eventID);
    expect(ids[0]).toMatch(/^AddToCart\./);
    expect(ids[1]).toBe("purchase.1042");
    expect(relayed.map((r) => r.id)).toEqual(ids);
    expect(relayed.every((r) => r.consent === "granted")).toBe(true);
  });

  it("nothing when the cookie banner's own answer is Reject, whatever was said about Meta", () => {
    store.set("tn_consent", "denied");
    startMeta(true);
    sendPageView(ID);
    trackMeta("add_to_cart", ADD);
    expect(fbq).not.toHaveBeenCalled();
    expect(relayed).toEqual([]);
  });

  it("a page view is a trackSingle: Meta's script drops a second PageView sent with track", () => {
    startMeta(true);
    sendPageView(ID);
    go("/cart");
    sendPageView(ID);
    sendPageView(ID);
    expect(fbq.mock.calls).toEqual([
      ["trackSingle", ID, "PageView"],
      ["trackSingle", ID, "PageView"],
    ]);
  });

  it("nothing before the pixel is started", () => {
    trackMeta("add_to_cart", ADD);
    expect(fbq).not.toHaveBeenCalled();
    expect(relayed).toEqual([]);
  });

  it("withdrawn consent stops the pixel and the relay, even before the page has reacted", () => {
    startMeta(true);
    store.set(MARKETING_KEY, "denied");
    trackMeta("add_to_cart", ADD);
    sendPageView(ID);
    stopMeta();
    trackMeta("add_to_cart", ADD);
    expect(fbq).not.toHaveBeenCalled();
    expect(relayed).toEqual([]);
  });

  it.each([
    "/account/login?phone=01712345678",
    "/account/reset-password?token=abc",
    "/account/confirm-email",
    "/search?q=shopper%40example.test",
    "/checkout",
    "/track-order",
    "/b/Ab3xYz",
  ])("nothing from %s after a client-side navigation", (path) => {
    startMeta(true);
    go(path);
    sendPageView(ID);
    trackMeta("sign_up", {});
    trackMeta("add_to_cart", ADD);
    expect(fbq).not.toHaveBeenCalled();
    expect(relayed).toEqual([]);
  });

  it("nothing on a page opened from an address about the shopper", () => {
    vi.stubGlobal("document", { referrer: "https://shop.test/account/login?phone=01712345678" });
    startMeta(true);
    sendPageView(ID);
    trackMeta("add_to_cart", ADD);
    expect(fbq).not.toHaveBeenCalled();
    expect(relayed).toEqual([]);
  });
});
