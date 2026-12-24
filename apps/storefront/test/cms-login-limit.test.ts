import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  attempt,
  clientIp,
  cmsRoute,
  limitCmsAuth,
  loginCounterCount,
  MAX_KEYS,
  resetLoginLimits,
} from "../src/payload/login-limit.ts";

// The CMS sign-in routes (owner decision 19 Dec 2026, security review of #1474): login 5 a minute
// and 20 an hour per address; "Forgot password" 10 per address and 3 per email in 15 minutes.

const T0 = Date.parse("2026-12-19T10:00:00Z");
const LOGIN = "users/login";
const FORGOT = "users/forgot-password";
const req = (ip: string, body?: unknown, method = "POST") =>
  new Request("https://admin.shop.test/cms/api/x", {
    method,
    headers: { "x-real-ip": ip, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(resetLoginLimits);
afterEach(() => vi.useRealTimers());

describe("sign-in limit", () => {
  it("allows 5 a minute per address, then says how long to wait; other addresses are not affected", () => {
    const waits = Array.from({ length: 6 }, () => attempt(LOGIN, "203.0.113.7", undefined, T0));
    expect(waits).toEqual([0, 0, 0, 0, 0, 60]);
    expect(attempt(LOGIN, "203.0.113.8", undefined, T0)).toBe(0);
    expect(attempt(LOGIN, "203.0.113.7", undefined, T0 + 60_000)).toBe(0);
  });

  it("allows 20 an hour per address even when spread over minutes", () => {
    const waits = Array.from({ length: 21 }, (_, i) =>
      attempt(LOGIN, "203.0.113.9", undefined, T0 + i * 61_000),
    );
    expect(waits.slice(0, 20).every((w) => w === 0)).toBe(true);
    expect(waits[20]).toBeGreaterThan(0);
    expect(attempt(LOGIN, "203.0.113.9", undefined, T0 + 3_600_000)).toBe(0);
  });
});

describe("Forgot password limit", () => {
  it("3 per email in 15 minutes, from any address", () => {
    const waits = ["198.51.100.1", "198.51.100.2", "198.51.100.3", "198.51.100.4"].map((ip) =>
      attempt(FORGOT, ip, "owner@shop.example", T0),
    );
    expect(waits).toEqual([0, 0, 0, 900]);
    expect(attempt(FORGOT, "198.51.100.5", "other@shop.example", T0)).toBe(0);
  });

  it("10 per address in 15 minutes, whatever the email", () => {
    const waits = Array.from({ length: 11 }, (_, i) =>
      attempt(FORGOT, "198.51.100.9", `s${i}@shop.example`, T0),
    );
    expect(waits.slice(0, 10).every((w) => w === 0)).toBe(true);
    expect(waits[10]).toBe(900);
  });

  it("reads the email from the JSON body, case-insensitive", async () => {
    vi.useFakeTimers({ now: T0 });
    for (let i = 0; i < 3; i++) {
      expect(
        await limitCmsAuth(req(`198.51.100.${i}`, { email: "Owner@Shop.example" }), [
          "users",
          "forgot-password",
        ]),
      ).toBeNull();
    }
    const res = await limitCmsAuth(req("198.51.100.20", { email: "owner@shop.example " }), [
      "users",
      "forgot-password",
    ]);
    expect(res?.status).toBe(429);
  });
});

describe("the message (issue 1804)", () => {
  it("is in the admin's language: its cookie, else the browser's, else English", async () => {
    vi.useFakeTimers({ now: T0 });
    const message = async (headers: Record<string, string>) => {
      const request = req("203.0.113.40", {});
      for (const [name, value] of Object.entries(headers)) request.headers.set(name, value);
      const res = await limitCmsAuth(request, ["users", "login"]);
      return res && ((await res.json()) as { errors: { message: string }[] }).errors[0]!.message;
    };
    for (let i = 0; i < 5; i++) expect(await message({})).toBeNull();
    const english = "Too many attempts. Try again later.";
    expect(await message({})).toBe(english);
    expect(await message({ cookie: "cms-lng=bn-BD" })).toMatch(/^অনেকবার চেষ্টা/);
    expect(await message({ "accept-language": "bn-BD,bn;q=0.9" })).toMatch(/^অনেকবার চেষ্টা/);
    expect(await message({ cookie: "cms-lng=en", "accept-language": "bn-BD" })).toBe(english);
  });
});

describe("cmsRoute: the limit follows the route Payload acts on (review L2)", () => {
  it("normalises escapes, double and trailing slashes, and case", () => {
    for (const slug of [
      ["users", "login"],
      ["users", "%6Cogin"],
      ["users", "%256Cogin"],
      ["users", "", "login"],
      ["users", "login", ""],
      ["users%2Flogin"],
      ["Users", "LOGIN"],
    ]) {
      expect([slug, cmsRoute(slug)]).toEqual([slug, LOGIN]);
    }
    expect(cmsRoute(["users", "%E0%A4%A"])).toBe("users/%e0%a4%a");
  });

  it("every spelling shares one counter", async () => {
    vi.useFakeTimers({ now: T0 });
    const spellings = [
      ["users", "login"],
      ["users", "%6Cogin"],
      ["users", "", "login"],
      ["users", "login", ""],
      ["USERS", "login"],
    ];
    for (const slug of spellings)
      expect(await limitCmsAuth(req("203.0.113.7", {}), slug)).toBeNull();
    const res = await limitCmsAuth(req("203.0.113.7", {}), ["users", "%6cogin"]);
    expect(res?.status).toBe(429);
    expect(res?.headers.get("retry-after")).toBe("60");
  });

  it("only counts POST, and only the sign-in routes", async () => {
    for (let i = 0; i < 10; i++) {
      expect(
        await limitCmsAuth(req("203.0.113.7", undefined, "GET"), ["users", "login"]),
      ).toBeNull();
      expect(await limitCmsAuth(req("203.0.113.7", {}), ["users", "me"])).toBeNull();
    }
  });
});

describe("addresses and the counter bound (review L1)", () => {
  it("reads the address Caddy sets; IPv6 by its /64; one shared bucket when missing", () => {
    expect(clientIp(new Headers({ "x-real-ip": " 203.0.113.7 " }))).toBe("203.0.113.7");
    expect(clientIp(new Headers({ "x-real-ip": "::ffff:203.0.113.7" }))).toBe("203.0.113.7");
    expect(clientIp(new Headers({ "x-real-ip": "2001:db8:1:2:aaaa::1" }))).toBe(
      "2001:db8:1:2::/64",
    );
    expect(clientIp(new Headers({ "x-real-ip": "2001:0db8:0001:0002:ffff:1:2:3" }))).toBe(
      "2001:db8:1:2::/64",
    );
    expect(clientIp(new Headers({ "x-real-ip": "2001:db8::9" }))).toBe("2001:db8:0:0::/64");
    expect(clientIp(new Headers())).toBe("-");
  });

  it("an IPv6 attacker rotating inside one /64 shares one counter", () => {
    const waits = Array.from({ length: 6 }, (_, i) =>
      attempt(
        LOGIN,
        clientIp(new Headers({ "x-real-ip": `2001:db8:1:2::${i + 1}` })),
        undefined,
        T0,
      ),
    );
    expect(waits.at(-1)).toBe(60);
  });

  it("when full, drops only expired counters and refuses new keys instead of live ones", () => {
    // Two per-IP windows per address: fill the map with live counters.
    for (let i = 0; loginCounterCount() < MAX_KEYS; i++) {
      attempt(LOGIN, `10.${i >> 16}.${(i >> 8) & 255}.${i & 255}`, undefined, T0);
    }
    expect(attempt(LOGIN, "203.0.113.50", undefined, T0)).toBe(60);
    expect(loginCounterCount()).toBe(MAX_KEYS);
    // A live counter is still there: its sixth attempt is refused.
    for (let i = 0; i < 4; i++) attempt(LOGIN, "10.0.0.0", undefined, T0);
    expect(attempt(LOGIN, "10.0.0.0", undefined, T0)).toBe(60);
    // Once the minute windows expire, new keys fit again.
    expect(attempt(LOGIN, "203.0.113.50", undefined, T0 + 61_000)).toBe(0);
  });
});
