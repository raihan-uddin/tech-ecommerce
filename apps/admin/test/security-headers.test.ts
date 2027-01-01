import { describe, expect, it } from "vitest";
import { POST as clearSession } from "../src/app/api/session/clear/route.ts";
import { SESSION_COOKIE } from "../src/lib/session-cookie.ts";
import { contentSecurityPolicy, makeNonce, securityHeaders } from "../src/lib/security-headers.ts";

const NONCE = "AAAAAAAAAAAAAAAAAAAAAA==";

const directive = (policy: string, name: string) =>
  policy.split("; ").find((part) => part.startsWith(`${name} `));

describe("contentSecurityPolicy (issue 2308)", () => {
  it("allows product photos from the client's own domains only, as the storefront does", () => {
    expect(directive(contentSecurityPolicy(NONCE, false, ["shop.example"]), "img-src")).toBe(
      "img-src 'self' data: blob: https://shop.example https://*.shop.example",
    );
    expect(
      directive(contentSecurityPolicy(NONCE, false, ["a.example", "b.example"]), "img-src"),
    ).toBe(
      "img-src 'self' data: blob: https://a.example https://*.a.example https://b.example https://*.b.example",
    );
  });

  it("leaves out anything that is not a bare host name", () => {
    for (const bad of [
      "",
      "*",
      "example",
      "a.example; script-src *",
      "https://a.example",
      "a..b",
    ]) {
      expect([bad, directive(contentSecurityPolicy(NONCE, false, [bad]), "img-src")]).toEqual([
        bad,
        "img-src 'self' data: blob:",
      ]);
    }
  });

  it("keeps every other directive as it was", () => {
    const policy = contentSecurityPolicy(NONCE, false, ["shop.example"]);
    const others = policy.split("; ").filter((part) => !part.startsWith("img-src "));
    expect(others.join("; ")).not.toContain("shop.example");
    expect(policy).toBe(
      [
        "default-src 'self'",
        `script-src 'self' 'nonce-${NONCE}' 'strict-dynamic'`,
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob: https://shop.example https://*.shop.example",
        "font-src 'self' data:",
        "connect-src 'self'",
        "frame-ancestors 'none'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ].join("; "),
    );
  });
});

describe("script nonce (issue 2322)", () => {
  it("scripts run only with the nonce: no 'unsafe-inline' for scripts, eval in development only", () => {
    const prod = directive(contentSecurityPolicy(NONCE, false), "script-src")!;
    expect(prod).toBe(`script-src 'self' 'nonce-${NONCE}' 'strict-dynamic'`);
    expect(prod).not.toContain("unsafe");
    expect(directive(contentSecurityPolicy(NONCE, true), "script-src")).toBe(
      `script-src 'self' 'nonce-${NONCE}' 'strict-dynamic' 'unsafe-eval'`,
    );
  });

  it("a fresh 128-bit base64 nonce each time", () => {
    const seen = new Set(Array.from({ length: 50 }, makeNonce));
    expect(seen.size).toBe(50);
    for (const nonce of seen) {
      expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
      expect(Buffer.from(nonce, "base64")).toHaveLength(16);
    }
  });

  it("refuses a nonce that could break out of the header", () => {
    for (const bad of ["", "short", `${NONCE}' 'unsafe-inline`, `${NONCE}; script-src *`]) {
      expect(() => contentSecurityPolicy(bad)).toThrow();
    }
  });

  it("the fixed headers carry no policy: the proxy sets it per request", () => {
    expect(securityHeaders().map((h) => h.key)).toEqual([
      "X-Content-Type-Options",
      "X-Frame-Options",
      "Referrer-Policy",
      "Permissions-Policy",
    ]);
  });
});

describe("POST /api/session/clear (issue 2322)", () => {
  const ask = (headers: Record<string, string>) =>
    clearSession(
      new Request("https://panel.example/api/session/clear", {
        method: "POST",
        headers,
        body: "{}",
      }),
    );
  const json = { "content-type": "application/json" };

  it("drops the cookie for this app's own pages", async () => {
    const res = await ask({ ...json, "sec-fetch-site": "same-origin" });
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toMatch(
      new RegExp(`^${SESSION_COOKIE}=;.*Max-Age=0`, "i"),
    );
    expect(await res.json()).toEqual({ next: "/login?error=expired" });
  });

  it("refuses another site, a link typed in, and a form post", async () => {
    for (const headers of [
      { ...json, "sec-fetch-site": "cross-site" },
      { ...json, "sec-fetch-site": "same-site" },
      { ...json, "sec-fetch-site": "none" },
      json,
      { "content-type": "text/plain", "sec-fetch-site": "same-origin" },
    ]) {
      const res = await ask(headers);
      expect(res.status).toBe(403);
      expect(res.headers.get("set-cookie")).toBeNull();
    }
  });
});

describe("Permissions-Policy (issue 2400)", () => {
  it("turns off device features and names no feature the browser does not know", () => {
    const policy = securityHeaders().find((h) => h.key === "Permissions-Policy")?.value;
    expect(policy).toBe("camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  });
});
