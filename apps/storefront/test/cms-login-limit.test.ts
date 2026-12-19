import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clientIp,
  limitCmsLogin,
  loginAttempt,
  loginCounterCount,
  MAX_KEYS,
  resetLoginLimits,
} from "../src/payload/login-limit.ts";

// The CMS sign-in, per IP (owner decision 19 Dec 2026: admin. may run without Cloudflare Access):
// 5 a minute and 20 an hour, whatever the answer.

const T0 = Date.parse("2026-12-19T10:00:00Z");
const login = (ip: string, method = "POST", path = "/cms/api/users/login") =>
  new Request(`https://admin.shop.test${path}`, { method, headers: { "x-real-ip": ip } });

beforeEach(resetLoginLimits);
afterEach(() => vi.useRealTimers());

describe("loginAttempt", () => {
  it("allows 5 a minute per IP, then says how long to wait; other IPs are not affected", () => {
    const waits = Array.from({ length: 6 }, () => loginAttempt("203.0.113.7", T0));
    expect(waits).toEqual([0, 0, 0, 0, 0, 60]);
    expect(loginAttempt("203.0.113.8", T0)).toBe(0);
    expect(loginAttempt("203.0.113.7", T0 + 60_000)).toBe(0);
  });

  it("allows 20 an hour per IP even when spread over minutes", () => {
    const waits = Array.from({ length: 21 }, (_, i) =>
      loginAttempt("203.0.113.9", T0 + i * 61_000),
    );
    expect(waits.slice(0, 20).every((w) => w === 0)).toBe(true);
    expect(waits[20]).toBeGreaterThan(0);
    expect(loginAttempt("203.0.113.9", T0 + 3_600_000)).toBe(0);
  });

  it("keeps the counters bounded under a flood of new addresses", () => {
    for (let i = 0; i < MAX_KEYS + 500; i++) loginAttempt(`10.0.${i >> 8}.${i & 255}`, T0);
    expect(loginCounterCount()).toBeLessThanOrEqual(MAX_KEYS + 1);
  });
});

describe("limitCmsLogin", () => {
  it("answers 429 with Retry-After on the 6th sign-in in a minute", async () => {
    vi.useFakeTimers({ now: T0 });
    for (let i = 0; i < 5; i++) expect(limitCmsLogin(login("203.0.113.7"))).toBeNull();
    const res = limitCmsLogin(login("203.0.113.7"))!;
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("60");
    expect((await res.json()).errors[0].message).toMatch(/Too many/);
  });

  it("only counts POST /cms/api/users/login", () => {
    for (let i = 0; i < 10; i++) {
      expect(limitCmsLogin(login("203.0.113.7", "GET"))).toBeNull();
      expect(limitCmsLogin(login("203.0.113.7", "POST", "/cms/api/users/me"))).toBeNull();
    }
  });

  it("reads the address Caddy sets, with one shared bucket when it is missing", () => {
    expect(clientIp(new Headers({ "x-real-ip": " 203.0.113.7 " }))).toBe("203.0.113.7");
    expect(clientIp(new Headers())).toBe("-");
  });
});
