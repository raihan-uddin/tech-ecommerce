import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

// Literal <head> SEO tag + BreadcrumbList JSON-LD snapshots (issue 852 / #262 / #263).
// Covers home, category, product, brand landing, brand hub, brands index, policy and showroom
// pages in EN and /bn. Snapshots are client-agnostic (origin and site name normalized at runtime)
// and contain zero build hashes or dates.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const expected = JSON.parse(
  readFileSync(new URL("./fixtures/head-snapshots.json", import.meta.url), "utf8"),
) as Record<string, unknown>;

test("head SEO tags and BreadcrumbList JSON-LD match literal snapshots (EN and /bn)", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "head metadata is identical across viewports");

  // Discover the active client's origin and display name dynamically so the snapshot stays
  // client-agnostic with no client names in e2e/.
  await page.goto("/");
  const canonical = await page.locator('head link[rel="canonical"]').getAttribute("href");
  const shopName = await page.locator('head meta[property="og:site_name"]').getAttribute("content");
  expect(canonical).toBeTruthy();
  expect(shopName).toBeTruthy();
  const origin = new URL(canonical!).origin;

  const normalize = (value: unknown) =>
    JSON.parse(
      JSON.stringify(value)
        .replaceAll(origin, "https://shop.example")
        .replaceAll(shopName!, "Shop"),
    );

  for (const [path, snap] of Object.entries(expected)) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(200);
    const actual = await page.evaluate(() => {
      const meta = (sel: string) =>
        [...document.querySelectorAll(sel)].map((m) => [
          m.getAttribute("property") || m.getAttribute("name"),
          m.getAttribute("content"),
        ]);
      const links = [
        ...document.querySelectorAll(
          'head link[rel="canonical"], head link[rel="alternate"][hreflang]',
        ),
      ].map((l) => [
        l.getAttribute("rel") +
          (l.getAttribute("hreflang") ? `:${l.getAttribute("hreflang")}` : ""),
        l.getAttribute("href"),
      ]);
      const ld = [...document.querySelectorAll('script[type="application/ld+json"]')]
        .map((s) => JSON.parse(s.textContent || "{}") as { "@type"?: string })
        .filter((d) => d["@type"] === "BreadcrumbList");
      return {
        title: document.title,
        description:
          document.querySelector('head meta[name="description"]')?.getAttribute("content") ?? null,
        robots: document.querySelector('head meta[name="robots"]')?.getAttribute("content") ?? null,
        links,
        og: meta('head meta[property^="og:"]'),
        twitter: meta('head meta[name^="twitter:"]'),
        breadcrumbList: ld[0] ?? null,
      };
    });
    expect(normalize(actual), path).toEqual(snap);
  }
});
