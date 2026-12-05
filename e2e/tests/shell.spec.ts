import { expect, test } from "@playwright/test";

// Storefront shell smoke (#129 #131-#134): header, mega menu, mobile menu, bottom bar, footer.
// Runs against E2E_BASE_URL. With E2E_MOCK=1 the storefront talks to e2e/mock/store-api.ts and
// the data-dependent checks (categories, business settings) run too.
test.skip(!process.env.E2E_BASE_URL, "set E2E_BASE_URL to a running storefront");
const mock = !!process.env.E2E_MOCK;

test.describe("desktop", () => {
  test.skip(({ isMobile }) => isMobile, "desktop only");

  test("header: search, cart, language switch", async ({ page }) => {
    await page.goto("/");
    const search = page.getByRole("search").filter({ visible: true });
    // The field is a combobox since it opens the suggestions panel (issue 876).
    await expect(search.locator('input[name="q"]')).toBeVisible();
    await expect(search.locator('input[name="q"]')).toHaveRole("combobox");
    await expect(search).toHaveAttribute("action", "/search");
    // Account link (accountsLive, #736): /account, which sends a signed-out shopper to login.
    await expect(page.getByRole("link", { name: /^Account/ })).toHaveAttribute("href", "/account");
    await page.getByRole("link", { name: "বাংলা" }).first().click();
    await expect(page).toHaveURL(/\/bn$/);
    await expect(page.locator("html")).toHaveAttribute("lang", "bn");
  });

  test("mega menu: links in SSR HTML, opens on hover, Esc closes and returns focus", async ({
    page,
    request,
  }) => {
    test.skip(!mock, "needs categories (E2E_MOCK=1)");
    const html = await (await request.get("/")).text();
    expect(html).toContain('href="/cctv-camera/ip-camera"');
    await page.goto("/");
    const item = page.locator("#category-nav li[data-menu]").first();
    const panel = item.locator("div").first();
    await expect(panel).toBeHidden();
    await item.hover();
    await expect(panel).toBeVisible();
    await item.getByRole("link").first().focus();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(item.getByRole("link").first()).toBeFocused();
  });

  test("sticky main bar does not shift layout on scroll", async ({ page }) => {
    await page.goto("/");
    const bar = page.locator("header .sticky");
    await page.mouse.wheel(0, 800);
    await expect(bar).toBeInViewport();
  });
});

test.describe("mobile", () => {
  test.skip(({ isMobile }) => !isMobile, "mobile only");

  test("menu drawer opens, traps focus in a modal dialog and closes on Esc", async ({ page }) => {
    await page.goto("/");
    const opener = page.locator("header").getByRole("button", { name: "Menu" });
    await opener.click();
    const dialog = page.locator("dialog#mobile-menu");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("navigation", { name: "Product categories" })).toBeVisible();
    // M02 (issue 893): the logo beside the close button; no phone number pinned at the bottom.
    await expect(dialog.locator("form").getByRole("img")).toBeVisible();
    await expect(dialog.locator('a[href^="tel:"]')).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test("bottom bar marks the page shown (issue 893)", async ({ page }) => {
    const bar = page.getByRole("navigation", { name: "Menu" }).last();
    await page.goto("/");
    await expect(bar.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
    await expect(bar.locator('[aria-current="page"]')).toHaveCount(1);
    await page.goto("/cart");
    await expect(bar.getByRole("link", { name: /^Cart/ })).toHaveAttribute("aria-current", "page");
    await expect(bar.getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current");
  });

  test("bottom bar is fixed and does not cover the footer", async ({ page }) => {
    await page.goto("/");
    const bar = page.getByRole("navigation", { name: "Menu" }).last();
    await expect(bar).toBeVisible();
    await page.keyboard.press("End");
    const footer = page.locator("footer");
    const [f, b] = [await footer.boundingBox(), await bar.boundingBox()];
    const scrollH = await page.evaluate(() => document.documentElement.scrollHeight);
    // body padding keeps the footer above the bar (2 px for sub-pixel layout)
    expect((f?.y ?? 0) + (f?.height ?? 0)).toBeLessThanOrEqual(scrollH - (b?.height ?? 0) + 2);
  });
});

test("icons: SVG, 48 px PNG (/favicon.ico) and apple-touch icon are linked and served", async ({
  page,
  request,
}) => {
  await page.goto("/");
  for (const sel of [
    'link[rel="icon"][type="image/svg+xml"]',
    'link[rel="icon"][sizes="48x48"]',
    'link[rel="apple-touch-icon"]',
  ]) {
    const href = await page.locator(sel).getAttribute("href");
    const res = await request.get(href!);
    expect(res.status(), sel).toBe(200);
  }
  const ico = await request.get("/favicon.ico");
  expect(ico.headers()["content-type"]).toBe("image/png");
});

test("footer: business details come from settings; empty legal ids are hidden", async ({
  page,
}) => {
  test.skip(!mock, "needs settings (E2E_MOCK=1)");
  await page.goto("/");
  const footer = page.locator("footer");
  await expect(footer.getByText("01700-000000")).toBeVisible();
  await expect(footer.getByText("TRAD/0000")).toBeVisible();
  await expect(footer.getByText("BIN (VAT)")).toHaveCount(0);
  // Payment marks (issue 885): the online methods from settings, then cash on delivery and showroom.
  const marks = footer.getByText("We accept").locator("xpath=following-sibling::ul[1]");
  await expect(marks.getByRole("listitem")).toHaveText([
    "bKash",
    "Nagad",
    "VISA",
    "Mastercard",
    "CODCash on Delivery",
    "Pay at showroom",
  ]);
  // The gateway name is the one in settings; the shop offers no EMI, so the line never says so.
  await expect(footer.getByText(/payments secured by/)).toHaveText(
    "Card payments secured by SSLCOMMERZ",
  );
  // Social links are round buttons named after the network (Figma 3:219).
  await expect(
    footer.getByRole("list", { name: "Follow us" }).getByRole("link", { name: "Facebook" }),
  ).toHaveAttribute("href", "https://facebook.example.com/sample");
});

// Owner bug, 5 Dec: one row per day with the times far to the right. Days with the same hours
// are one row, and each time sits right after its day.
for (const [locale, heading, rows] of [
  ["en", "Opening hours", ["Sat–Thu", "10:00–20:00", "Fri", "Closed"]],
  ["bn", "খোলার সময়", ["শনি–বৃহস্পতি", "10:00–20:00", "শুক্র", "বন্ধ"]],
] as const) {
  test(`footer opening hours (${locale}): day ranges in compact rows`, async ({ page }) => {
    test.skip(!mock, "needs settings (E2E_MOCK=1)");
    await page.goto(locale === "en" ? "/" : "/bn");
    const hours = page
      .locator("footer")
      .getByRole("heading", { name: heading })
      .locator("xpath=following-sibling::dl[1]");
    await expect(hours.locator("dt, dd")).toHaveText([...rows]);
    const boxes = await hours
      .locator("dt, dd")
      .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()));
    const [day, time, day2, time2] = boxes as { left: number; right: number; top: number }[];
    // The time starts 12 px after the longest day label, on the same line; rows share columns.
    expect(time!.left - day!.right).toBe(12);
    expect(time!.top).toBe(day!.top);
    expect(time2!.left).toBe(time!.left);
    expect(day2!.left).toBe(day!.left);
  });
}

test("tablet header (TT-01, issue 894): dark bar with inline search, category row, no bottom bar", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "sets its own tablet viewport");
  await page.setViewportSize({ width: 834, height: 1194 });
  await page.goto("/");
  const header = page.locator("header").filter({ visible: true });
  await expect(header).toHaveCount(1);
  const search = header.getByRole("search");
  // Inline: the search sits in the first row, beside the logo.
  expect((await search.boundingBox())!.y).toBeLessThan(40);
  await expect(header.getByRole("navigation", { name: "Product categories" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Menu" })).toBeHidden();
  expect(await page.evaluate(() => getComputedStyle(document.body).paddingBottom)).toBe("0px");
});

// Owner bug, 5 Dec (Figma Bottom Bar 3:273): legal block left, payment block right, 132 px tall.
test("footer bottom bar: legal ids in one dotted row, 60x34 marks, secured line", async ({
  page,
  isMobile,
}) => {
  test.skip(!mock, "needs settings (E2E_MOCK=1)");
  test.skip(isMobile, "desktop bar; phones stack the two blocks");
  await page.goto("/");
  const bar = page.locator("footer > div").last();
  expect((await bar.boundingBox())!.height).toBe(132);
  const legal = bar.getByRole("definition");
  await expect(legal).toHaveText(["TRAD/0000", "000000000000", "DBID-0000"]);
  // One row, each id 24 px after the one before (a middle dot with 10 px either side).
  const ids = await bar
    .locator("dl > div")
    .evaluateAll((els) =>
      els.map((e) =>
        [e.querySelector("dt")!, e.querySelector("dd")!].map((x) =>
          x.getBoundingClientRect().toJSON(),
        ),
      ),
    );
  for (const [i, [dt, dd]] of ids.entries()) {
    expect(dt.top).toBe(ids[0]![0].top);
    if (i) expect(Math.round(dt.left - ids[i - 1]![1].right)).toBe(24);
    expect(dd.left).toBeGreaterThan(dt.left);
  }
  expect(
    await bar
      .locator("dl > div")
      .nth(1)
      .evaluate((e) => getComputedStyle(e, "::before").content),
  ).toBe('"·"');
  // The first id starts at the copyright line's left edge: its own dot is clipped away.
  const copyright = await bar.getByText(/All rights reserved/).boundingBox();
  expect(ids[0]![0].left).toBe(copyright!.x);
  // Payment marks: 34 px tall on one row, right-aligned with "We accept" and the secured line.
  const marks = bar.getByText("We accept").locator("xpath=following-sibling::ul[1]/li");
  const boxes = await marks.evaluateAll((els) =>
    els.map((e) => e.getBoundingClientRect().toJSON()),
  );
  expect(boxes.every((b) => b.height === 34 && b.top === boxes[0].top)).toBe(true);
  // Mastercard is its two discs in a 52 px mark (3:285), named for screen readers.
  const mastercard = await marks.filter({ hasText: "Mastercard" }).boundingBox();
  expect(mastercard!.width).toBe(52);
  const secured = await bar.getByText("Card payments secured by SSLCOMMERZ").boundingBox();
  const accept = await bar.getByText("We accept").boundingBox();
  const right = boxes.at(-1).right;
  expect(Math.round(secured!.x + secured!.width)).toBe(Math.round(right));
  expect(Math.round(accept!.x + accept!.width)).toBe(Math.round(right));
  expect(copyright!.x + copyright!.width).toBeLessThan(boxes[0].left);

  await page.goto("/bn");
  await expect(page.locator("footer").getByText(/দ্বারা সুরক্ষিত/)).toHaveText(
    "কার্ড পেমেন্ট SSLCOMMERZ দ্বারা সুরক্ষিত",
  );
});
