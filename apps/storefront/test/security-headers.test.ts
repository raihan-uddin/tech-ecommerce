import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, securityHeaders } from "../src/lib/security-headers.ts";

const directive = (csp: string, name: string) =>
  csp.split("; ").find((d) => d.startsWith(`${name} `)) ?? "";

describe("contentSecurityPolicy", () => {
  const csp = contentSecurityPolicy(["shop.test"]);

  it("allows the client's own hosts for images and nothing else from outside", () => {
    expect(directive(csp, "img-src")).toContain("https://shop.test https://*.shop.test");
    expect(directive(csp, "default-src")).toBe("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
  });

  it("allows GA4: gtag.js from googletagmanager.com, hits to google-analytics.com", () => {
    expect(directive(csp, "script-src")).toContain("https://www.googletagmanager.com");
    expect(directive(csp, "connect-src")).toContain("https://*.google-analytics.com");
  });

  it("allows eval() in development only", () => {
    expect(csp).not.toContain("unsafe-eval");
    expect(directive(contentSecurityPolicy(["shop.test"], true), "script-src")).toContain(
      "'unsafe-eval'",
    );
  });
});

describe("securityHeaders", () => {
  it("sets the full set once each", () => {
    expect(securityHeaders(["shop.test"]).map((h) => h.key)).toEqual([
      "Content-Security-Policy",
      "X-Content-Type-Options",
      "X-Frame-Options",
      "Referrer-Policy",
      "Permissions-Policy",
    ]);
  });
});
