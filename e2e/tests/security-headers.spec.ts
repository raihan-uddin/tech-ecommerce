import { expect, test } from "@playwright/test";
import { addFromProductPage } from "./helpers.ts";

// Security headers and the Content-Security-Policy (issue 34), against the production build.
test.skip(!process.env.E2E_BASE_URL, "set E2E_BASE_URL to a running storefront");

test("every response carries the security headers", async ({ request }) => {
  for (const path of ["/", "/bn", "/no-such-page-xyz", "/robots.txt"]) {
    const headers = (await request.get(path)).headers();
    const csp = headers["content-security-policy"] ?? "";
    for (const directive of [
      "default-src 'self'",
      "frame-ancestors 'none'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ]) {
      expect([path, csp]).toEqual([path, expect.stringContaining(directive)]);
    }
    // The production build never allows eval().
    expect(csp).not.toContain("unsafe-eval");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["permissions-policy"]).toContain("camera=()");
    expect(headers["x-powered-by"]).toBeUndefined();
  }
});

test("the reset-password page keeps no-referrer", async ({ request }) => {
  for (const path of ["/account/reset-password", "/bn/account/reset-password"]) {
    const headers = (await request.get(path)).headers();
    expect(headers["referrer-policy"]).toBe("no-referrer");
    expect(headers["content-security-policy"]).toContain("default-src 'self'");
  }
});

test("no page breaks the Content-Security-Policy", async ({ page, isMobile }) => {
  test.skip(!process.env.E2E_MOCK, "needs the mock Store API (E2E_MOCK=1)");
  // Runs before the page's own scripts, on every navigation; init scripts are not under the CSP.
  const violations: string[] = [];
  await page.exposeFunction("tnCspViolation", (v: string) => violations.push(v));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      const report = (window as unknown as { tnCspViolation(v: string): void }).tnCspViolation;
      report(`${location.pathname}: ${e.violatedDirective} ${e.blockedURI}`);
    });
  });

  const drawer = await addFromProductPage(page, "/hikvision-ipc2102-4mp", isMobile);
  await expect(drawer).toBeVisible();
  for (const path of [
    "/",
    "/bn",
    "/cctv-camera/ip-camera",
    "/search?q=camera",
    "/cart",
    "/checkout",
    "/account/login",
    "/account/reset-password",
    "/contact",
    "/no-such-page-xyz",
  ]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
  }
  expect(violations).toEqual([]);
});
