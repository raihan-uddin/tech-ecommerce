import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, securityHeaders } from "../src/lib/security-headers.ts";

const directive = (policy: string, name: string) =>
  policy.split("; ").find((part) => part.startsWith(`${name} `));

describe("contentSecurityPolicy (issue 2308)", () => {
  it("allows product photos from the client's own domains only, as the storefront does", () => {
    expect(directive(contentSecurityPolicy(false, ["shop.example"]), "img-src")).toBe(
      "img-src 'self' data: blob: https://shop.example https://*.shop.example",
    );
    expect(directive(contentSecurityPolicy(false, ["a.example", "b.example"]), "img-src")).toBe(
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
      expect([bad, directive(contentSecurityPolicy(false, [bad]), "img-src")]).toEqual([
        bad,
        "img-src 'self' data: blob:",
      ]);
    }
  });

  it("keeps every other directive as it was", () => {
    const policy = contentSecurityPolicy(false, ["shop.example"]);
    const others = policy.split("; ").filter((part) => !part.startsWith("img-src "));
    expect(others.join("; ")).not.toContain("shop.example");
    expect(policy).toBe(
      [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline'",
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
    expect(securityHeaders(false, ["shop.example"])[0]!.value).toBe(policy);
  });
});

describe("Permissions-Policy (issue 2400)", () => {
  it("turns off device features and names no feature the browser does not know", () => {
    const policy = securityHeaders().find((h) => h.key === "Permissions-Policy")?.value;
    expect(policy).toBe("camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  });
});
