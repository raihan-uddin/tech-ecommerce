import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyPixel, mountPixel } from "../src/components/analytics/meta-loader.ts";
import { trackMeta } from "../src/components/analytics/meta.ts";
import { CONSENT_EVENT, writeConsent } from "../src/lib/consent.ts";
import { forgetMarketing, MARKETING_KEY, readMarketing } from "../src/lib/meta-pixel.ts";

// The pixel around a script that arrives late (issue 558). `arrive()` stands in for fbevents.js: like
// the real one it replays what `fbq` queued, holds events while consent is revoked, and reads the
// address when it sends, not when the event was made. Nothing is requested.

const ID = "123456789012345";
const config = { pixelId: ID, serverEvents: true, domains: ["shop.test"] };
const ADD = { value: 3200, items: [{ item_id: "prod_1", quantity: 1 }] };
const PHONE = "/account/login?phone=01712345678";

type Fbq = { queue: unknown[][]; callMethod?: (...a: unknown[]) => void };
let store: Map<string, string>;
let scripts: { src: string; onload?: () => void }[];
let cookies: string[];
let sent: { name: unknown; href: string }[];
let relayed: string[];
let win: EventTarget & { fbq?: Fbq; location: URL; history: History; localStorage: Storage };

const arrive = () => {
  const fbq = win.fbq!;
  let revoked = false;
  let held: unknown[][] = [];
  let viewed = false;
  const run = (...args: unknown[]) => {
    if (args[0] === "consent") {
      revoked = args[1] === "revoke";
      if (!revoked) {
        const events = held;
        held = [];
        for (const e of events) run(...e);
      }
    } else if (args[0] === "track" || args[0] === "trackSingle") {
      const name = args[0] === "track" ? args[1] : args[2];
      if (revoked) held.push(args);
      // A second `track` PageView in one page load is dropped.
      else if (args[0] === "track" && name === "PageView" && viewed) return;
      else {
        viewed ||= name === "PageView";
        sent.push({ name, href: win.location.href });
      }
    }
  };
  fbq.callMethod = run;
  for (const args of fbq.queue.splice(0)) run(...args);
  scripts.at(-1)!.onload!();
};

/** A client-side navigation, or the shop's own replaceState (the page effects come after). */
const go = (path: string, how: "pushState" | "replaceState" = "pushState") =>
  win.history[how]({}, "", path);
const answer = (choice: "granted" | "denied") => {
  writeConsent(win.localStorage, choice);
  if (choice === "denied") forgetMarketing(win.localStorage);
  win.dispatchEvent(new Event(CONSENT_EVENT));
};
const accepted = () => {
  store.set("tn_consent", "granted");
  store.set(MARKETING_KEY, "granted");
};

let unmount: (() => void) | undefined;
beforeEach(() => {
  store = new Map();
  scripts = [];
  cookies = [];
  sent = [];
  relayed = [];
  const move = (_: unknown, __: string, url: string) => {
    win.location = new URL(url, win.location);
  };
  win = Object.assign(new EventTarget(), {
    location: new URL("https://shop.test/cart"),
    history: { pushState: move, replaceState: move } as unknown as History,
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    } as unknown as Storage,
    requestIdleCallback: (f: () => void) => f(),
  });
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", {
    referrer: "",
    readyState: "complete",
    createElement: () => ({}),
    head: { appendChild: (el: { src: string }) => scripts.push(el) },
    set cookie(v: string) {
      cookies.push(v);
    },
  });
  vi.stubGlobal("navigator", {});
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_: string, init: RequestInit) => {
      relayed.push((JSON.parse(String(init.body)) as { name: string }).name);
      return new Response(null, { status: 204 });
    }),
  );
});
afterEach(() => {
  unmount?.();
  unmount = undefined;
  vi.unstubAllGlobals();
});

describe("Meta's script arriving late", () => {
  beforeEach(accepted);

  it("until then fbq holds only the setup, revoked first; the relay does not wait", () => {
    unmount = mountPixel(config);
    trackMeta("add_to_cart", ADD);
    expect(scripts.map((s) => s.src)).toEqual(["https://connect.facebook.net/en_US/fbevents.js"]);
    expect(win.fbq!.queue).toEqual([
      ["consent", "revoke"],
      ["set", "autoConfig", false, ID],
      ["init", ID],
    ]);
    expect(relayed).toEqual(["AddToCart"]);
    arrive();
    expect(sent).toEqual([
      { name: "PageView", href: "https://shop.test/cart" },
      { name: "AddToCart", href: "https://shop.test/cart" },
    ]);
    // The relay had its copy already.
    expect(relayed).toEqual(["AddToCart"]);
  });

  it("arriving on a sign-in page with a phone number, it sends nothing; the next clean page does", () => {
    unmount = mountPixel(config);
    trackMeta("add_to_cart", ADD);
    go(PHONE);
    arrive();
    expect(sent).toEqual([]);
    go("/cctv-camera");
    expect(sent).toEqual([{ name: "PageView", href: "https://shop.test/cctv-camera" }]);
  });

  it("a Reject before it arrives drops what waited", () => {
    unmount = mountPixel(config);
    trackMeta("add_to_cart", ADD);
    answer("denied");
    arrive();
    answer("granted");
    expect(sent.map((e) => e.name)).toEqual(["PageView"]);
  });

  it("a Reject before it was asked for: it is never loaded", () => {
    const idle: (() => void)[] = [];
    Object.assign(win, { requestIdleCallback: (f: () => void) => idle.push(f) });
    unmount = mountPixel(config);
    answer("denied");
    for (const f of idle) f();
    expect(scripts).toEqual([]);
  });
});

describe("a purchase, once per order", () => {
  const PURCHASE = { transaction_id: "1042", value: 12100, items: [{ item_id: "prod_1" }] };
  const KEY = "purchase:1042";
  const buy = () => trackMeta("purchase", PURCHASE, KEY);
  const names = () => sent.map((e) => e.name).filter((n) => n === "Purchase");
  /** The page is closed: what waited in memory is gone, the storage stays. */
  const reload = () => {
    unmount!();
    delete win.fbq;
    Object.assign(win, { __tnFb: undefined, __tnFbLoad: undefined });
    sent = [];
  };
  const beacon = (taken: boolean) => vi.stubGlobal("navigator", { sendBeacon: () => taken });
  const saved = () => store.get("tn_fb_once") ?? "[]";
  beforeEach(() => {
    accepted();
    win.location = new URL("https://shop.test/order-confirmed");
  });

  it("no relay, page closed before Meta's script ran: the next visit sends it, and only once", () => {
    const browserOnly = { ...config, serverEvents: false };
    unmount = mountPixel(browserOnly);
    buy();
    expect(saved()).toBe("[]");
    reload();
    unmount = mountPixel(browserOnly);
    // The page's effect ran twice before the script did.
    buy();
    buy();
    arrive();
    expect(names()).toHaveLength(1);
    expect(saved()).toContain(KEY);
    reload();
    unmount = mountPixel(browserOnly);
    buy();
    arrive();
    expect(names()).toEqual([]);
  });

  it("taken by the relay before the script ran: not sent again, but this page's pixel copy still goes", () => {
    beacon(true);
    unmount = mountPixel(config);
    buy();
    expect(saved()).toContain(KEY);
    arrive();
    expect(names()).toHaveLength(1);
    reload();
    unmount = mountPixel(config);
    buy();
    arrive();
    expect(names()).toEqual([]);
  });

  it("a relay that did not take it does not count as sent", async () => {
    beacon(false);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 502 })),
    );
    unmount = mountPixel(config);
    buy();
    await Promise.resolve();
    await Promise.resolve();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(saved()).toBe("[]");
  });
});

describe("an error in Meta's script", () => {
  it("never breaks a navigation", () => {
    accepted();
    unmount = mountPixel(config);
    arrive();
    win.fbq!.callMethod = () => {
      throw new Error("fbevents");
    };
    expect(() => go("/cctv-camera")).not.toThrow();
    expect(() => go(PHONE, "replaceState")).not.toThrow();
    expect(win.location.pathname).toBe("/account/login");
    win.fbq!.callMethod = () => {};
  });
});

describe("a change of address without a new path", () => {
  beforeEach(() => {
    accepted();
    win.location = new URL("https://shop.test/brands");
    unmount = mountPixel(config);
    arrive();
    sent = [];
  });

  it.each([
    ["the router's push", "pushState", "/brands?q=shopper%40example.test"],
    ["the builder's replaceState", "replaceState", "/brands?p=eyJhIjoxfQ"],
    ["a hash", "replaceState", "/brands#token=abc"],
  ] as const)("%s pauses the pixel at once, and a clean address resumes it", (_, how, url) => {
    go(url, how);
    trackMeta("add_to_cart", ADD);
    // Straight to fbq, past the shop's own check: the pixel itself is paused as well.
    win.fbq!.callMethod!("track", "Held");
    expect(sent).toEqual([]);
    expect(relayed).toEqual([]);
    go("/brands?sort=newest", how);
    for (const e of sent) expect(e.href).toBe("https://shop.test/brands?sort=newest");
    expect(sent.map((e) => e.name)).toContain("PageView");
  });

  it.each(["popstate", "hashchange"])("%s is seen too", (event) => {
    win.location = new URL("https://shop.test/brands#token=abc");
    win.dispatchEvent(new Event(event));
    win.fbq!.callMethod!("track", "Held");
    expect(sent).toEqual([]);
  });

  it("a filter or a chosen variant is not a second page view", () => {
    go("/brands?sort=newest", "replaceState");
    go("/brands#variant=variant_01J8Z5T7QK3M9N2P4R6S8V0WXY", "replaceState");
    applyPixel();
    expect(sent).toEqual([]);
    trackMeta("add_to_cart", ADD);
    expect(sent.map((e) => e.name)).toEqual(["AddToCart"]);
  });
});

describe("an Accept of Meta, then a Reject while the shop has no pixel id", () => {
  it("does not come back with the pixel id; its cookies are cleared", () => {
    unmount = mountPixel(config);
    answer("granted");
    expect(readMarketing(win.localStorage)).toBe("granted");
    expect(scripts).toHaveLength(1);
    // Staff remove the id: the component is gone. An older page's Reject wrote only `tn_consent`.
    unmount();
    writeConsent(win.localStorage, "denied");
    scripts = [];
    cookies = [];
    unmount = mountPixel(config);
    trackMeta("add_to_cart", ADD);
    expect(scripts).toEqual([]);
    expect(relayed).toEqual([]);
    expect(cookies.some((c) => c.startsWith("_fbp=;"))).toBe(true);
    expect(cookies.some((c) => c.startsWith("_fbc=;"))).toBe(true);
  });

  it("nor after a later Accept of Google Analytics alone: the visitor is asked about Meta again", () => {
    accepted();
    answer("denied");
    expect(readMarketing(win.localStorage)).toBeNull();
    answer("granted");
    const asked = vi.fn();
    win.addEventListener("tn:consent-open", asked);
    unmount = mountPixel(config);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(scripts).toEqual([]);
  });
});
