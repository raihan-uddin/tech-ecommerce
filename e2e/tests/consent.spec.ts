import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

// Cookie consent + GA4 (#269, #549). Needs the mock Store API (its storefront settings carry the
// test GA4 id G-TEST000001). gtag.js is stubbed: no request ever reaches Google.
test.skip(!process.env.E2E_MOCK, "needs the mock Store API (E2E_MOCK=1)");
test.skip(!process.env.CLIENT, "needs CLIENT=<id> (the client the storefront was built for)");

const ID = "G-TEST000001";
const base = new URL(process.env.E2E_BASE_URL ?? "http://localhost:3000");
// The client's production domain (clients/<CLIENT>/client.json), resolved to this server below.
const domain: string = process.env.CLIENT
  ? JSON.parse(
      readFileSync(
        new URL(`../../clients/${process.env.CLIENT}/client.json`, import.meta.url),
        "utf8",
      ),
    ).domains[0]
  : "example.invalid";

test.use({
  // No saved choice: the banner must show.
  storageState: { cookies: [], origins: [] },
  // The client's own domain resolves to the test server, so a page can run as on production.
  launchOptions: { args: [`--host-resolver-rules=MAP ${domain} ${base.hostname}`] },
});

/** Records every request to Google's tag servers and answers it with an empty script. */
async function stubGoogle(page: Page): Promise<string[]> {
  const hits: string[] = [];
  await page.route(/googletagmanager\.com|google-analytics\.com/, (route) => {
    hits.push(route.request().url());
    return route.fulfill({ contentType: "text/javascript", body: "" });
  });
  return hits;
}

const banner = (page: Page) => page.getByRole("region", { name: "Cookie consent" });

test.describe("staging / localhost host", () => {
  test("banner first; accept is remembered, and no tag ever loads off production", async ({
    page,
  }) => {
    const hits = await stubGoogle(page);
    await page.goto("/");
    await expect(banner(page)).toBeVisible();
    await expect(banner(page).getByRole("link", { name: "Privacy Policy" })).toHaveAttribute(
      "href",
      "/privacy",
    );
    await banner(page).getByRole("button", { name: "Accept" }).click();
    await expect(banner(page)).toBeHidden();

    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect(banner(page)).toBeHidden();
    expect(hits).toEqual([]);
    expect(await page.evaluate(() => "gtag" in window)).toBe(false);
  });

  test("reject is remembered; Cookie settings in the footer reopens the banner", async ({
    page,
  }) => {
    await page.goto("/");
    await banner(page).getByRole("button", { name: "Reject" }).click();
    await expect(banner(page)).toBeHidden();
    await page.reload();
    await expect(page.getByRole("button", { name: "Cookie settings" })).toBeVisible();
    await expect(banner(page)).toBeHidden();
    await page.getByRole("button", { name: "Cookie settings" }).click();
    await expect(banner(page)).toBeVisible();
  });

  test("বাংলা banner on /bn", async ({ page }) => {
    await page.goto("/bn");
    const bn = page.getByRole("region", { name: "কুকি সম্মতি" });
    await expect(bn).toBeVisible();
    await expect(bn.getByRole("button", { name: "সম্মতি দিন" })).toBeVisible();
    await expect(bn.getByRole("link", { name: "গোপনীয়তা নীতি" })).toHaveAttribute(
      "href",
      "/bn/privacy",
    );
  });

  test("phones: the banner sits above the bottom navigation", async ({ page, isMobile }) => {
    test.skip(!isMobile, "bottom navigation is phones only");
    await page.goto("/");
    const box = await banner(page).boundingBox();
    const nav = await page.locator("nav.fixed.bottom-0").boundingBox();
    expect(box && nav && box.y + box.height <= nav.y + 1).toBe(true);
  });

  const recentCookie = async (page: Page) =>
    (await page.context().cookies()).find((c) => c.name === "tn_recent");

  for (const c of [
    {
      prefix: "",
      banner: "Cookie consent",
      accept: "Accept",
      reject: "Reject",
      settings: "Cookie settings",
      emptyCart: "Your cart is empty",
      recent: "Recently Viewed",
    },
    {
      prefix: "/bn",
      banner: "কুকি সম্মতি",
      accept: "সম্মতি দিন",
      reject: "সম্মতি দেব না",
      settings: "কুকি সেটিংস",
      emptyCart: "আপনার কার্ট খালি",
      recent: "সম্প্রতি দেখা পণ্য",
    },
  ]) {
    test(`${c.prefix || "/"}: declining consent on home clears tn_recent and hides Recently Viewed on cart (issue 998)`, async ({
      page,
    }) => {
      const region = page.getByRole("region", { name: c.banner });
      await page.goto(c.prefix || "/");
      await expect(region).toBeVisible();
      await region.getByRole("button", { name: c.accept }).click();
      await expect(region).toBeHidden();

      await page.goto(`${c.prefix}/hikvision-ipc2102-4mp`);
      await expect.poll(async () => (await recentCookie(page))?.value).toBeTruthy();
      await page.goto(`${c.prefix}/uniview-ipc2101-3mp`);
      await expect.poll(async () => (await recentCookie(page))?.value).toContain("%2C");

      await page.goto(c.prefix || "/");
      await page.getByRole("button", { name: c.settings }).click();
      await expect(region).toBeVisible();
      await region.getByRole("button", { name: c.reject }).click();
      await expect(region).toBeHidden();
      await expect.poll(() => recentCookie(page)).toBeUndefined();

      await page.goto(`${c.prefix}/cart`);
      await expect(page.getByRole("heading", { name: c.emptyCart, level: 1 })).toBeVisible();
      await expect(page.getByRole("heading", { name: c.recent })).toHaveCount(0);
    });
  }
});

test.describe("production host", () => {
  const prod = `http://${domain}:${base.port || 80}`;

  // Owner decision, 14 Dec 2026 (Consent Mode for all): gtag.js loads for every visitor on the
  // production host, cookieless until Accept; Accept and Reject only switch analytics storage.
  const queueOf = (page: Page) =>
    page.evaluate(() =>
      ((window as unknown as { dataLayer: IArguments[] }).dataLayer ?? []).map((a) =>
        Array.from(a).slice(0, 3),
      ),
    );
  const DENIED_ALL = {
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
    analytics_storage: "denied",
  };

  test("before a choice: gtag.js loads cookieless; accept grants analytics storage only", async ({
    page,
  }) => {
    const hits = await stubGoogle(page);
    const loaded = page.waitForRequest(/googletagmanager\.com\/gtag\/js/);
    await page.goto(`${prod}/`);
    await expect(banner(page)).toBeVisible();
    expect((await loaded).url()).toContain(`id=${ID}`);
    const before = await queueOf(page);
    expect(before[0]).toEqual(["consent", "default", DENIED_ALL]);
    expect(before).toContainEqual(["config", ID]);
    expect(before).not.toContainEqual(["consent", "update", { analytics_storage: "granted" }]);

    await banner(page).getByRole("button", { name: "Accept" }).click();
    await expect
      .poll(() => queueOf(page))
      .toContainEqual(["consent", "update", { analytics_storage: "granted" }]);

    // Remembered: the next visit grants analytics storage straight away, without asking.
    hits.length = 0;
    await page.goto(`${prod}/`);
    await expect(banner(page)).toBeHidden();
    await expect.poll(() => hits.some((u) => u.includes("gtag/js"))).toBe(true);
    await expect
      .poll(() => queueOf(page))
      .toContainEqual(["consent", "update", { analytics_storage: "granted" }]);
  });

  // Issue 555: real-user Web Vitals as `web_vitals` events, the same shape before and after Accept
  // (Consent Mode decides cookies, not whether the metric is sent). FCP and TTFB report on load.
  const vitals = async (page: Page) =>
    (await queueOf(page))
      .filter((c) => c[0] === "event" && c[1] === "web_vitals")
      .map((c) => c[2] as Record<string, unknown>);
  const KEYS = [
    "client",
    "locale",
    "metric_id",
    "metric_name",
    "metric_rating",
    "metric_value",
    "navigation_type",
    "non_interaction",
    "page_type",
  ];
  const expectShape = (e: Record<string, unknown>, locale: string) => {
    expect(Object.keys(e).filter((k) => !KEYS.includes(k))).toEqual([]);
    expect(e).toMatchObject({
      metric_name: expect.stringMatching(/^(LCP|INP|CLS|FCP|TTFB)$/),
      metric_value: expect.any(Number),
      metric_rating: expect.stringMatching(/^(good|needs-improvement|poor)$/),
      metric_id: expect.any(String),
      page_type: "home",
      locale,
      client: process.env.CLIENT,
      non_interaction: true,
    });
    expect(Number.isInteger(e.metric_value)).toBe(true);
  };

  test("Web Vitals (issue 555): web_vitals events with page type, locale and client, consent denied then granted", async ({
    page,
  }) => {
    await stubGoogle(page);
    await page.goto(`${prod}/`);
    await expect(banner(page)).toBeVisible();
    // No choice yet: consent is denied, and the metrics still go out as cookieless pings.
    await expect.poll(async () => (await vitals(page)).map((e) => e.metric_name)).toContain("FCP");
    const denied = await queueOf(page);
    expect(denied[0]).toEqual(["consent", "default", DENIED_ALL]);
    expect(denied).not.toContainEqual(["consent", "update", { analytics_storage: "granted" }]);
    for (const e of await vitals(page)) expectShape(e, "en");

    // Accepted: the same events, now with analytics storage granted; /bn reports locale bn.
    await banner(page).getByRole("button", { name: "Accept" }).click();
    await page.goto(`${prod}/bn`);
    await expect.poll(async () => (await vitals(page)).map((e) => e.metric_name)).toContain("FCP");
    expect(await queueOf(page)).toContainEqual([
      "consent",
      "update",
      { analytics_storage: "granted" },
    ]);
    for (const e of await vitals(page)) expectShape(e, "bn");
  });

  test("reject: the tag stays cookieless and is never granted", async ({ page }) => {
    const hits = await stubGoogle(page);
    await page.goto(`${prod}/`);
    await banner(page).getByRole("button", { name: "Reject" }).click();
    // Only the next visit's requests count (the first one loaded the tag too).
    hits.length = 0;
    await page.goto(`${prod}/`);
    await expect.poll(() => hits.some((u) => u.includes("gtag/js"))).toBe(true);
    await expect
      .poll(async () => (await queueOf(page))[0])
      .toEqual(["consent", "default", DENIED_ALL]);
    const queue = await queueOf(page);
    expect(queue).not.toContainEqual(["consent", "update", { analytics_storage: "granted" }]);
  });
});

// Issue 1098: the banner is in the server HTML, so it paints with the page instead of after
// hydration (it was the late LCP element). The HTML is the same for every visitor (ADR 0006); a
// small inline script hides that copy before the first paint when a choice is saved.
test.describe("banner in the first paint (issue 1098)", () => {
  /** Blocks the app's JavaScript chunks: the page stays as the server sent it (no hydration). */
  const noHydration = (page: Page) =>
    page.route(/\/_next\/static\/chunks\/.*\.js/, (route) => route.abort());

  test("no saved choice: the banner shows before hydration", async ({ page }) => {
    await noHydration(page);
    await page.goto("/");
    await expect(banner(page)).toBeVisible();
    await expect(banner(page).getByRole("button", { name: "Accept" })).toBeVisible();
  });

  test("saved choice: the server copy never shows, before or after hydration", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("tn_consent", "denied"));
    await noHydration(page);
    await page.goto("/");
    await expect(page.locator("[data-consent-banner]")).toBeAttached();
    await expect(banner(page)).toBeHidden();

    await page.unrouteAll();
    await page.goto("/");
    await expect(banner(page)).toBeHidden();
    await expect(page.locator("[data-consent-banner]")).toHaveCount(0);
  });

  test("server HTML: the hide script comes before the pending banner", async ({ request }) => {
    // The choice lives in localStorage, which the server never sees, so the HTML cannot vary by it
    // (ADR 0006). What matters is the order: the script must run before the banner is parsed.
    const html = await (await request.get("/")).text();
    const script = html.indexOf('localStorage.getItem("tn_consent")');
    const pending = html.search(/data-consent-banner[^>]*data-consent-pending/);
    expect(script).toBeGreaterThan(-1);
    expect(pending).toBeGreaterThan(script);
  });

  test("phones: short text, so the banner is never the LCP element; wider screens: full text", async ({
    page,
    isMobile,
  }) => {
    await page.goto("/");
    const shown = isMobile ? "Analytics cookies are set only" : "We use Google Analytics to see";
    const hidden = isMobile ? "We use Google Analytics to see" : "Analytics cookies are set only";
    await expect(banner(page).getByText(shown)).toBeVisible();
    await expect(banner(page).getByText(hidden)).toBeHidden();
    if (!isMobile) return;
    // Issue 1098: on phones the long text was the largest text block of the first screen.
    for (const path of ["/", "/bn"]) {
      await page.goto(path);
      await expect(page.locator("[data-consent-banner]")).toBeVisible();
      const lcpInBanner = await page.evaluate(
        () =>
          new Promise<boolean>((resolve) => {
            new PerformanceObserver((list) => {
              const last = list.getEntries().at(-1) as LargestContentfulPaint;
              resolve(!!last.element?.closest("[data-consent-banner]"));
            }).observe({ type: "largest-contentful-paint", buffered: true });
          }),
      );
      expect(lcpInBanner, path).toBe(false);
    }
  });

  test("/bn preloads the regular Bengali face; English pages preload no font", async ({
    request,
  }) => {
    // /bn home is prerendered at build time; /bn/search is rendered per request. Both need it.
    for (const path of ["/bn", "/bn/search?q=camera"]) {
      const bn = await (await request.get(path)).text();
      expect(bn, path).toMatch(
        /<link rel="preload" href="[^"]*hind-siliguri-bengali-400[^"]*" as="font"/,
      );
      expect(bn, path).not.toMatch(/rel="preload"[^>]*hind-siliguri-bengali-(600|700)/);
    }
    const en = await (await request.get("/")).text();
    expect(en).not.toMatch(/rel="preload"[^>]*as="font"/);
  });
});
