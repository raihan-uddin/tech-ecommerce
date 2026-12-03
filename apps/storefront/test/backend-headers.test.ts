import { beforeEach, describe, expect, it, vi } from "vitest";

// next/headers is request-scoped; the tests give each case its own incoming headers and cookies.
const incoming = { headers: new Headers(), cookies: new Map<string, string>() };
vi.mock("next/headers", () => ({
  headers: async () => incoming.headers,
  cookies: async () => ({
    get: (name: string) =>
      incoming.cookies.has(name) ? { name, value: incoming.cookies.get(name) } : undefined,
  }),
}));

const { AUTH_COOKIE, backendClientHeaders, clientIp } =
  await import("../src/lib/backend-headers.ts");

beforeEach(() => {
  incoming.headers = new Headers();
  incoming.cookies = new Map();
});

describe("clientIp", () => {
  it("prefers cf-connecting-ip (Cloudflare, passed on by Caddy)", () => {
    const h = new Headers({ "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "10.0.0.1" });
    expect(clientIp(h)).toBe("203.0.113.7");
  });

  it("otherwise the LAST x-forwarded-for entry; a spoofed leading entry is ignored", () => {
    const h = new Headers({ "x-forwarded-for": "1.2.3.4, 198.51.100.9" });
    expect(clientIp(h)).toBe("198.51.100.9");
  });

  it("IPv6, and nothing for junk or a missing header", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "2001:db8::1" }))).toBe("2001:db8::1");
    expect(clientIp(new Headers({ "x-forwarded-for": "evil; x=y" }))).toBeNull();
    expect(clientIp(new Headers({ "cf-connecting-ip": "not an ip" }))).toBeNull();
    expect(clientIp(new Headers())).toBeNull();
  });
});

describe("backendClientHeaders", () => {
  it("sets x-forwarded-for to the shopper's IP, not the client-supplied first entry", async () => {
    incoming.headers = new Headers({ "x-forwarded-for": "6.6.6.6, 198.51.100.9" });
    expect(await backendClientHeaders()).toEqual({ "x-forwarded-for": "198.51.100.9" });
  });

  it("forwards the customer session as a bearer token when signed in", async () => {
    incoming.headers = new Headers({ "cf-connecting-ip": "203.0.113.7" });
    incoming.cookies.set(AUTH_COOKIE, "jwt-123");
    expect(await backendClientHeaders()).toEqual({
      "x-forwarded-for": "203.0.113.7",
      authorization: "Bearer jwt-123",
    });
  });

  it("guest with no proxy headers: no extra headers", async () => {
    expect(await backendClientHeaders()).toEqual({});
  });
});
