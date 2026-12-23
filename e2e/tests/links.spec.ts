import { expect, test, type Page } from "@playwright/test";
import {
  addFromProductPage,
  clientHasContent,
  clientPage,
  expectNoPlaceholders,
  pageIndexable,
} from "./helpers.ts";

// No dead ends (#757): every link in the header, top bar, mobile menu, bottom bar and footer, and
// the checkout's terms / privacy links, resolves (EN and /bn, desktop and mobile). Info pages are
// the client's Markdown (clients/<id>/content); the e2e client build has all of them.
test.skip(!process.env.E2E_BASE_URL, "set E2E_BASE_URL to a running storefront");
const mock = !!process.env.E2E_MOCK;

/** Same-origin links outside <main>: the shell on every page. */
async function shellLinks(page: Page): Promise<string[]> {
  const hrefs = await page
    .locator('a[href^="/"]:not(main a)')
    .evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
  return [...new Set(hrefs)].filter(Boolean);
}

for (const prefix of ["", "/bn"]) {
  test(`shell links resolve (${prefix || "/"})`, async ({ page }) => {
    await page.goto(prefix || "/");
    const links = await shellLinks(page);
    expect(links).toEqual(expect.arrayContaining([`${prefix}/about`, `${prefix}/track-order`]));
    for (const href of links) {
      const res = await page.request.get(href);
      expect(res.status(), href).toBeLessThan(400);
    }
  });
}

test("account links are shown and lead to sign in (#736)", async ({ page }) => {
  await page.goto("/");
  const links = page.locator('a[href^="/account"]');
  expect(await links.count()).toBeGreaterThan(0);
  // Signed out: /account sends you to sign in, and back afterwards.
  await page.goto("/account");
  await expect(page).toHaveURL((u) => u.pathname === "/account/login");
  expect(new URL(page.url()).searchParams.get("next")).toBe("/account");
});

test("info page: heading, canonical, hreflang only when approved, Bangla text at /bn", async ({
  page,
}) => {
  await page.goto("/terms");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(clientPage("terms").title);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/terms$/);
  // Approved pages are indexable, with hreflang between the approved versions. A draft or
  // placeholder page is noindex with no hreflang set (issue 798).
  const noindex = page.locator('meta[name="robots"][content*="noindex"]');
  const alternates = page.locator('link[rel="alternate"][hreflang]');
  if (pageIndexable("terms")) {
    await expect(noindex).toHaveCount(0);
    await expect(page.locator('link[rel="alternate"][hreflang="bn"]')).toHaveAttribute(
      "href",
      /\/bn\/terms$/,
    );
  } else {
    await expect(noindex).toHaveCount(1);
    await expect(alternates).toHaveCount(0);
  }
  // No review note reaches a customer.
  await expect(page.locator("main")).not.toContainText("to confirm");
  await page.goto("/bn/terms");
  await expect(page.locator("html")).toHaveAttribute("lang", "bn");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(clientPage("terms", "bn").title);
  await expectNoPlaceholders(page);
});

test("contact page: details come from admin settings", async ({ page }) => {
  test.skip(!mock, "needs business settings (E2E_MOCK=1)");
  await page.goto("/contact");
  const main = page.locator("main");
  await expect(main).toContainText("01700-000000");
  // The info card's link; the client's text below it has its own.
  await expect(
    main.getByTestId("contact-aside").getByRole("link", { name: "Get directions" }),
  ).toHaveAttribute("href", "https://maps.example.com/sample");
  const ld = await page.locator('script[type="application/ld+json"]').first().textContent();
  expect(JSON.parse(ld ?? "{}")).toMatchObject({ "@type": "ElectronicsStore" });
});

for (const prefix of ["", "/bn"]) {
  test(`checkout terms, refund and privacy open in a new tab and resolve (${prefix || "/"})`, async ({
    page,
    isMobile,
  }) => {
    test.skip(!mock, "needs a cart (E2E_MOCK=1)");
    const bn = prefix === "/bn";
    // The helper clicks the English button; the cart cookie carries over to /bn.
    await addFromProductPage(page, "/hikvision-ipc2102-4mp", isMobile);
    await page.goto(`${prefix}/checkout`);
    // Issue 1549: a client without the warranty page shows two links, never a dead one.
    const refund = clientHasContent("warranty");
    const names = [
      { name: bn ? "শর্তাবলি" : "Terms", href: "/terms" },
      ...(refund ? [{ name: bn ? "রিফান্ড নীতি" : "Refund", href: "/warranty#refund" }] : []),
      { name: bn ? "গোপনীয়তা নীতি" : "Privacy", href: "/privacy" },
    ];
    const label = page.locator("label", { has: page.getByRole("checkbox", { name: /./ }) }).last();
    await expect(label.getByRole("link")).toHaveCount(names.length);
    for (const { name, href } of names) {
      const link = label.getByRole("link", { name, exact: true });
      await expect(link).toHaveAttribute("target", "_blank");
      await expect(link).toHaveAttribute("rel", /noopener/);
      const target = (await link.getAttribute("href")) ?? "";
      expect(target, name).toBe(`${prefix}${href}`);
      const res = await page.request.get(target);
      expect(res.status(), name).toBe(200);
      // The refund link lands on a section that exists on the page.
      if (href.endsWith("#refund")) expect(await res.text()).toContain('id="refund"');
    }
  });
}
