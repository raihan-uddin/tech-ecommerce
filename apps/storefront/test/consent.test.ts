import { describe, expect, it } from "vitest";
import {
  isTagFreePath,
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
  it("loads only with a valid id, after accept, on a production domain", () => {
    expect(shouldLoadGa(ID, "granted", "shop.test", domains)).toBe(true);
    expect(shouldLoadGa(ID, "granted", "www.shop.test", domains)).toBe(true);
  });

  it("never before a choice or after reject", () => {
    expect(shouldLoadGa(ID, null, "shop.test", domains)).toBe(false);
    expect(shouldLoadGa(ID, "denied", "shop.test", domains)).toBe(false);
  });

  it("never on staging, previews or localhost (no tags on noindex hosts)", () => {
    for (const host of ["staging.shop.test", "localhost:3000", "127.0.0.1:3000", null]) {
      expect(shouldLoadGa(ID, "granted", host, domains)).toBe(false);
    }
  });

  it("never without an id or with a malformed one", () => {
    for (const id of [null, undefined, "", "UA-1234-1", 'G-abc");alert(1)//']) {
      expect(shouldLoadGa(id, "granted", "shop.test", domains)).toBe(false);
    }
  });
});

describe("gtagQueue", () => {
  it("Consent Mode v2: all denied by default, then analytics storage granted, then config", () => {
    const q = gtagQueue(ID);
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
  it("the reset page never gets the banner or a tag, in any locale", () => {
    for (const p of [
      "/account/reset-password",
      "/bn/account/reset-password",
      "/account/reset-password/",
    ])
      expect(isTagFreePath(p)).toBe(true);
    for (const p of ["/", "/account", "/account/login", "/bn/account/reset-password-x", null])
      expect(isTagFreePath(p)).toBe(false);
  });
});
