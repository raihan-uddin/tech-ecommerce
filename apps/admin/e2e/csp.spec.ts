import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

// Issue 2322: scripts run only with the response's nonce, and every page still hydrates.

const fake = "http://127.0.0.1:4011";
const repo = join(import.meta.dirname, "../../..");
const client = JSON.parse(
  readFileSync(join(repo, "clients", process.env.CLIENT ?? "", "client.json"), "utf8"),
) as { domains: string[] };

const PAGES = [
  "/",
  "/catalogue",
  "/catalogue/prices",
  "/catalogue/products/new",
  "/catalogue/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2P",
  "/orders",
  "/customers",
  "/customers/cus_01JG3Z8Q4W5E6R7T8Y9W0V0001",
  "/promotions",
  "/promotions/campaigns/new",
  "/promotions/coupons/new",
  "/insights",
  "/seo",
  "/settings",
  "/apps",
  "/automations",
  "/site-editor",
  "/nope",
];

/**
 * Reports that are not from this change: zod tries `Function("")` once to see whether it may
 * compile (it falls back when refused; the old policy refused it too), and the fake API serves
 * product photos from its own address, which is not a client domain.
 */
const expected = (report: string) =>
  report === "script-src eval" || report.startsWith("img-src http://127.0.0.1:4011/");

const scriptSrc = (policy: string) =>
  policy.split("; ").find((part) => part.startsWith("script-src "))!;

function nonceOf(policy: string | null): string {
  const match = /'nonce-([A-Za-z0-9+/=]+)'/.exec(policy ?? "");
  expect(match, policy ?? "no policy").not.toBeNull();
  return match![1]!;
}

/** Every <script> tag in the served HTML carries this response's nonce. */
function expectScriptsNonced(html: string, nonce: string) {
  const tags = html.match(/<script\b[^>]*>/g) ?? [];
  expect(tags.length).toBeGreaterThan(0);
  for (const tag of tags) expect(tag).toContain(`nonce="${nonce}"`);
}

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill("staff@example.com");
  await page.getByLabel("Password").fill("right-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/$/);
}

const hydrated = (page: Page) =>
  page.waitForFunction(() =>
    [...document.querySelectorAll("body *")].some((el) =>
      Object.keys(el).some((key) => key.startsWith("__reactFiber")),
    ),
  );

test.beforeEach(async ({ page }) => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __csp: string[] }).__csp = seen;
    document.addEventListener("securitypolicyviolation", (e) =>
      seen.push(`${e.violatedDirective} ${e.blockedURI}`),
    );
  });
});

test("the policy has a fresh nonce per answer and no inline scripts without it", async ({
  request,
}) => {
  const first = await request.get("/login");
  const second = await request.get("/login");
  const policy = first.headers()["content-security-policy"]!;
  expect(scriptSrc(policy)).toMatch(
    /^script-src 'self' 'nonce-[A-Za-z0-9+/]{22}==' 'strict-dynamic'$/,
  );
  expect(policy).not.toMatch(/script-src[^;]*unsafe/);
  expect(policy).toContain("style-src 'self' 'unsafe-inline'");
  expect(policy).toContain("frame-ancestors 'none'");
  for (const domain of client.domains) expect(policy).toContain(` https://*.${domain}`);
  expect(nonceOf(policy)).not.toBe(nonceOf(second.headers()["content-security-policy"]!));
  expectScriptsNonced(await first.text(), nonceOf(policy));
  // No cache may keep a page, or its nonce would be handed out again.
  expect(first.headers()["cache-control"]).toContain("no-store");

  // The other headers are still there.
  expect(first.headers()["x-frame-options"]).toBe("DENY");
  expect(first.headers()["x-content-type-options"]).toBe("nosniff");
  expect(first.headers()["referrer-policy"]).toBe("no-referrer");
  expect(first.headers()["permissions-policy"]).toContain("camera=()");

  // A redirect carries the policy too.
  const redirect = await request.get("/orders", { maxRedirects: 0 });
  expect(redirect.status()).toBe(307);
  nonceOf(redirect.headers()["content-security-policy"] ?? null);
});

test("every page hydrates under the policy, with no blocked script", async ({ page }) => {
  const console: string[] = [];
  page.on("console", (msg) => {
    const text = msg.text();
    if (/Content Security Policy/i.test(text) && !/'unsafe-eval'|127\.0\.0\.1:4011/.test(text)) {
      console.push(text);
    }
  });
  await signIn(page);
  for (const path of PAGES) {
    const response = await page.goto(path);
    const policy = response!.headers()["content-security-policy"] ?? null;
    expectScriptsNonced(await response!.text(), nonceOf(policy));
    await hydrated(page);
    expect([
      path,
      (await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp)).filter(
        (report) => !expected(report),
      ),
    ]).toEqual([path, []]);
  }
  expect(console).toEqual([]);
});

test("injected markup cannot run a script", async ({ page }) => {
  await page.goto("/login");
  await hydrated(page);
  // What an XSS would try: an inline event handler put into the page.
  await page.evaluate(() => {
    const box = document.createElement("div");
    box.innerHTML = '<img src="data:," onerror="window.__ran = true" alt="">';
    document.body.append(box);
  });
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __csp: string[] }).__csp))
    .toEqual([expect.stringMatching(/^script-src(-attr)? inline$/)]);
  expect(
    await page.evaluate(() => (window as unknown as { __ran?: boolean }).__ran),
  ).toBeUndefined();
});

test("another site cannot sign staff out: the cookie clear is a same-origin POST", async ({
  page,
  request,
}) => {
  expect((await request.get("/api/session/clear", { maxRedirects: 0 })).status()).toBe(405);
  const cross = await request.post("/api/session/clear", {
    headers: { "content-type": "application/json", "sec-fetch-site": "cross-site" },
    data: "{}",
  });
  expect(cross.status()).toBe(403);
  expect(cross.headers()["set-cookie"]).toBeUndefined();

  await signIn(page);
  expect((await page.context().cookies()).some((c) => c.name.endsWith("tn_admin"))).toBe(true);
  // A link from another page of the app to the old address leaves the session alone.
  await page.goto("/api/session/clear");
  expect((await page.context().cookies()).some((c) => c.name.endsWith("tn_admin"))).toBe(true);
});
