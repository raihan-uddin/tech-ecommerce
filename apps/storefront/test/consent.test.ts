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
      "/account/add-email",
      "/bn/account/add-email",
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

  /** A page whose moves are noted as "<path> <GA4 on or off at that moment>". */
  const page = (path: string) => {
    const seen: string[] = [];
    let onPopstate = () => {};
    const go = (_state: unknown, _unused: string, url?: string | URL | null) => {
      if (url) w.location.href = new URL(url, w.location.href).href;
      note();
    };
    const w = {
      location: { href: `https://shop.test${path}` },
      history: { pushState: go, replaceState: go },
      addEventListener: (_type: string, listener: () => void) => (onPopstate = listener),
    } as unknown as Parameters<typeof pauseGaOnPrivatePages>[0];
    const note = () => {
      const off = (w as unknown as Record<string, unknown>)[`ga-disable-${ID}`];
      seen.push(`${new URL(w.location.href).pathname} ${off ? "off" : "on"}`);
    };
    pauseGaOnPrivatePages(w, ID);
    /** Back and forward: the address has changed already when the listener runs. */
    const back = (to: string) => {
      w.location.href = `https://shop.test${to}`;
      onPopstate();
      note();
    };
    return { history: w.history, back, seen };
  };

  it("moves inside the site: GA4 is off before the address is a private page's", () => {
    const { history, back, seen } = page("/account/packages");
    history.pushState(null, "", "/cart?x=1");
    back("/");
    history.pushState(null, "", "/bn/b/CODE");
    history.replaceState(null, "", undefined);
    expect(seen).toEqual(["/cart on", "/ on", "/bn/b/CODE off", "/bn/b/CODE off"]);
  });

  it("private page, then Back or a link before the reload: GA4 stays off in this document", () => {
    const { history, back, seen } = page("/account/packages");
    history.pushState(null, "", "/b/CODE");
    back("/account/packages");
    history.pushState(null, "", "/cart");
    expect(seen).toEqual(["/b/CODE off", "/account/packages off", "/cart off"]);

    const forward = page("/cart");
    forward.back("/b/CODE");
    forward.back("/cart");
    expect(forward.seen).toEqual(["/b/CODE off", "/cart off"]);
  });
});
