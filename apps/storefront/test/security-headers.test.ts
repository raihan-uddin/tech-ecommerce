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

  it("allows YouTube's privacy mode, Vimeo's player and Turnstile as frames, nothing else (907, 733, 34)", () => {
    expect(directive(csp, "frame-src")).toBe(
      "frame-src https://www.youtube-nocookie.com https://player.vimeo.com https://challenges.cloudflare.com",
    );
    expect(csp).toBe(
      [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' https://www.googletagmanager.com https://challenges.cloudflare.com https://static.cloudflareinsights.com",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob: https://shop.test https://*.shop.test https://www.googletagmanager.com https://*.google-analytics.com",
        "font-src 'self' data:",
        "connect-src 'self' https://*.google-analytics.com https://analytics.google.com https://*.analytics.google.com https://*.googletagmanager.com https://cloudflareinsights.com",
        "media-src 'self' https://shop.test https://*.shop.test",
        "frame-src https://www.youtube-nocookie.com https://player.vimeo.com https://challenges.cloudflare.com",
        "frame-ancestors 'none'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ].join("; "),
    );
    // No YouTube or other Google host joins the script or connect lists: the player runs in
    // its own origin.
    expect(csp.replace(directive(csp, "frame-src"), "")).not.toMatch(/youtube|ytimg/);
  });

  it("plays an uploaded video only from the shop and its media host (733)", () => {
    expect(directive(csp, "media-src")).toBe(
      "media-src 'self' https://shop.test https://*.shop.test",
    );
    // A video file never comes from Vimeo or YouTube themselves: they play in their own frames.
    expect(directive(csp, "media-src")).not.toMatch(/vimeo|youtube/);
  });

  it("allows Cloudflare Web Analytics: beacon from static.cloudflareinsights.com", () => {
    expect(directive(csp, "script-src")).toContain("https://static.cloudflareinsights.com");
    expect(directive(csp, "connect-src")).toContain("https://cloudflareinsights.com");
  });

  it("allows GA4: gtag.js from googletagmanager.com, hits to google-analytics.com", () => {
    expect(directive(csp, "script-src")).toContain("https://www.googletagmanager.com");
    expect(directive(csp, "connect-src")).toContain("https://*.google-analytics.com");
  });

  it("allows Meta's two hosts only for a shop with a pixel id (558), and nothing else changes", () => {
    expect(csp).not.toMatch(/facebook/);
    const meta = contentSecurityPolicy(["shop.test"], false, true);
    const added = (name: string) =>
      directive(meta, name)
        .split(" ")
        .filter((s) => !directive(csp, name).split(" ").includes(s));
    expect(added("script-src")).toEqual(["https://connect.facebook.net"]);
    expect(added("img-src")).toEqual(["https://www.facebook.com"]);
    expect(added("connect-src")).toEqual(["https://www.facebook.com"]);
    expect(
      meta
        .replaceAll(" https://connect.facebook.net", "")
        .replaceAll(" https://www.facebook.com", ""),
    ).toBe(csp);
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

describe("Permissions-Policy (issue 2400)", () => {
  it("turns off device features and names no feature the browser does not know", () => {
    const policy = securityHeaders(["shop.test"]).find(
      (h) => h.key === "Permissions-Policy",
    )?.value;
    expect(policy).toBe("camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  });
});
