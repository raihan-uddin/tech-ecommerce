import { describe, expect, it } from "vitest";
import {
  isTagFreePath,
  pauseGaOnPrivatePages,
  CONSENT_KEY,
  gtagQueue,
  readConsent,
  shouldLoadGa,
  writeConsent,
} from "../src/lib/consent.ts";

// #549 / #269: GA4 only after consent, only on production domains, with Consent Mode v2 defaults.

const memory = () => {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
};

const domains = ["shop.test"];
const ID = "G-ABC123XYZ9";

describe("consent storage", () => {
  it("remembers accept and reject; anything else means no choice yet", () => {
    const store = memory();
    expect(readConsent(store)).toBeNull();
    writeConsent(store, "granted");
    expect(readConsent(store)).toBe("granted");
    writeConsent(store, "denied");
    expect(readConsent(store)).toBe("denied");
    store.setItem(CONSENT_KEY, "maybe");
    expect(readConsent(store)).toBeNull();
  });

  it("blocked storage: no choice, and saving does not throw", () => {
    const blocked = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(readConsent(blocked)).toBeNull();
    expect(() => writeConsent(blocked, "granted")).not.toThrow();
    expect(readConsent(undefined)).toBeNull();
  });
});

describe("shouldLoadGa", () => {
  it("loads with a valid id on a production domain, whatever the choice (Consent Mode for all)", () => {
    expect(shouldLoadGa(ID, "shop.test", domains)).toBe(true);
    expect(shouldLoadGa(ID, "www.shop.test", domains)).toBe(true);
  });

  it("never on staging, previews or localhost (no tags on noindex hosts)", () => {
    for (const host of ["staging.shop.test", "localhost:3000", "127.0.0.1:3000", null]) {
      expect(shouldLoadGa(ID, host, domains)).toBe(false);
    }
  });

  it("never without an id or with a malformed one", () => {
    for (const id of [null, undefined, "", "UA-1234-1", 'G-abc");alert(1)//']) {
      expect(shouldLoadGa(id, "shop.test", domains)).toBe(false);
    }
  });
});

describe("gtagQueue", () => {
  it("no choice or Reject: everything denied (cookieless pings), then config", () => {
    for (const choice of [null, "denied"] as const) {
      const q = gtagQueue(ID, choice);
      expect(q.map((c) => c.slice(0, 2))).toEqual([
        ["consent", "default"],
        ["js", expect.any(Date)],
        ["config", ID],
      ]);
      expect(q[0]![2]).toMatchObject({ analytics_storage: "denied", ad_storage: "denied" });
    }
  });

  it("an earlier Accept: all denied by default, then analytics storage granted, then config", () => {
    const q = gtagQueue(ID, "granted");
    expect(q.map((c) => c.slice(0, 2))).toEqual([
      ["consent", "default"],
      ["consent", "update"],
      ["js", expect.any(Date)],
      ["config", ID],
    ]);
    expect(q[0]![2]).toEqual({
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
      analytics_storage: "denied",
    });
    // Ads signals stay denied: accepting grants analytics only.
    expect(q[1]![2]).toEqual({ analytics_storage: "granted" });
  });
});

describe("tag-free pages (PR 736 review, L3)", () => {
  it("the reset and email-confirm pages never get the banner or a tag, in any locale", () => {
    for (const p of [
      "/account/reset-password",
      "/bn/account/reset-password",
      "/account/reset-password/",
      "/account/confirm-email",
      "/bn/account/confirm-email",
      "/email-preferences",
      "/bn/email-preferences",
      `/b/${"C".repeat(22)}`,
      `/bn/b/${"C".repeat(22)}`,
    ])
      expect(isTagFreePath(p)).toBe(true);
    for (const p of [
      "/",
      "/account",
      "/account/login",
      "/bn/account/reset-password-x",
      "/account/confirm-email-x",
      "/email-preferences-x",
      "/b",
      "/brand/x",
      null,
    ])
      expect(isTagFreePath(p)).toBe(false);
  });

  it("moves inside the site: GA4 is off before the address is a private page's, on after it", () => {
    const seen: string[] = [];
    const off = () => (w as unknown as Record<string, unknown>)[`ga-disable-${ID}`];
    let onPopstate = () => {};
    const go = (_state: unknown, _unused: string, url?: string | URL | null) => {
      if (url) w.location.href = new URL(url, w.location.href).href;
      seen.push(`${new URL(w.location.href).pathname} ${off() ? "off" : "on"}`);
    };
    const w = {
      location: { href: "https://shop.test/account/packages" },
      history: { pushState: go, replaceState: go },
      addEventListener: (_type: string, listener: () => void) => (onPopstate = listener),
    } as unknown as Parameters<typeof pauseGaOnPrivatePages>[0];
    pauseGaOnPrivatePages(w, ID);

    w.history.pushState(null, "", "/bn/b/CODE");
    w.history.replaceState(null, "", undefined);
    w.history.pushState(null, "", "/cart?x=1");
    w.history.replaceState(null, "", "https://shop.test/b/CODE");
    expect(seen).toEqual(["/bn/b/CODE off", "/bn/b/CODE off", "/cart on", "/b/CODE off"]);

    // Back and forward: the address has changed already.
    w.location.href = "https://shop.test/";
    onPopstate();
    expect(off()).toBe(false);
    w.location.href = "https://shop.test/b/CODE";
    onPopstate();
    expect(off()).toBe(true);
  });
});
