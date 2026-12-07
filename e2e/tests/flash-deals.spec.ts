import { createHmac } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";

// Home Flash Deals and the deals page (issue 1073; T-01 198:144, TM-01 198:10595). The deal is a
// shop-wide state of the mock Store API (POST /__mock/flash-deal), so this file runs serially
// after every other project and puts "no deal" back at the end.
const SECRET = process.env.REVALIDATE_SECRET;
test.skip(
  !process.env.E2E_BASE_URL || !process.env.E2E_MOCK || !SECRET,
  "needs E2E_BASE_URL, E2E_MOCK=1 and REVALIDATE_SECRET",
);
test.describe.configure({ mode: "serial" });

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";

type Row = { id: string; quantity?: number; claimed?: number; sold_out?: boolean };

// Six sellable products and one call-for-price product (prod_7), which no deal can show.
// prod_4 is out of stock.
const IDS = ["prod_1", "prod_2", "prod_4", "prod_5", "prod_6", "prod_9", "prod_7"];
const WITH_QUANTITY: Row[] = IDS.map((id) =>
  id === "prod_1" || id === "prod_2" ? { id, quantity: 1000, claimed: 620 } : { id },
);
const NO_QUANTITY: Row[] = IDS.map((id) => ({ id }));
const HOUR = 3600;

/** Sets the mock shop's flash deal (null = none) and drops the storefront's cached listings. */
async function setDeal(
  request: APIRequestContext,
  deal: { ends_in: number; products: Row[] } | null,
) {
  await request.post(`${MOCK}/__mock/flash-deal`, deal ? { data: deal } : {});
  // As the backend does: the listings and the page of the product a test opens.
  const body = JSON.stringify({ tags: ["listing", "product:uniview-ipc2101-3mp"] });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const res = await request.post("/api/revalidate", {
    headers: {
      "content-type": "application/json",
      "x-revalidate-timestamp": timestamp,
      "x-revalidate-signature":
        "sha256=" + createHmac("sha256", SECRET!).update(`${timestamp}.${body}`).digest("hex"),
    },
    data: body,
  });
  expect(res.status()).toBe(200);
}

test.afterAll(async ({ request }) => {
  await setDeal(request, null);
  // Rebuild what this file rendered, so no cached copy with deal prices outlives it.
  for (const path of [
    "/",
    "/bn",
    "/deals",
    "/bn/deals",
    "/sitemaps/pages.xml",
    "/sitemaps/bn.xml",
  ]) {
    await request.get(path);
  }
});

test("no deal, no section: home has none, /deals says so and is noindex, the sitemap skips it", async ({
  request,
  page,
}) => {
  await setDeal(request, null);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByTestId("flash-deals")).toHaveCount(0);

  await page.goto("/deals");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("No flash deal right now");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(page.getByTestId("product-grid")).toHaveCount(0);

  const sitemap = await (await request.get("/sitemaps/pages.xml")).text();
  expect(sitemap).not.toContain("/deals");
});

test("live deal on desktop: countdown, claimed bar from real counts, one row of deal cards", async ({
  request,
  page,
}) => {
  await setDeal(request, { ends_in: 2 * HOUR, products: WITH_QUANTITY });
  await page.goto("/");
  const section = page.getByTestId("flash-deals");
  await expect(section).toBeVisible();
  await expect(section.getByRole("heading", { level: 2, name: "Flash Deals" })).toBeVisible();

  // Hours, minutes and seconds tick; assistive technology gets the end in words instead.
  const boxes = section.getByTestId("flash-countdown").filter({ visible: true });
  await expect(boxes).toHaveText(/Ends in01Hrs59Min\d{2}Sec/);
  const first = await boxes.textContent();
  await expect(boxes).not.toHaveText(first!);
  for (const c of await section.getByTestId("flash-countdown").all()) {
    await expect(c).toHaveAttribute("aria-hidden", "true");
  }
  await expect(
    section.locator("[aria-live], [role=timer]").filter({ hasText: /Hrs|Min|Sec/ }),
  ).toHaveCount(0);
  await expect(section.locator("time")).toHaveText(
    /^Ends \d{1,2} \w+(,| at) \d{1,2}:\d{2}\s?[ap]m, Bangladesh time$/i,
  );

  // 2 × 1,000 units, 2 × 620 ordered.
  const bar = section.getByRole("progressbar", { name: "How much of the deal is claimed" });
  await expect(bar).toHaveAttribute("aria-valuenow", "62");
  await expect(section.getByTestId("flash-claimed")).toHaveText("62% claimed · 760 left");

  // Five cards in one row at 1440: in stock first, so the out-of-stock one is not among them.
  const cards = section.getByTestId("product-grid").locator("> li").filter({ visible: true });
  await expect(cards).toHaveCount(5);
  await expect(section.locator("ul > li[data-stock=out_of_stock]")).toHaveCount(0);
  // The deal price with the former price and the saving (20 % under ৳2,350).
  const camera = cards.filter({ hasText: "Uniview IPC2101-3MP IP Camera" });
  await expect(camera).toContainText("৳1,880");
  await expect(camera).toContainText("৳2,350");
  await expect(camera).toContainText("-20%");
  await expect(section.getByText("Call for price")).toHaveCount(0);

  // Keyboard: the link takes focus with a visible ring and opens the deals page.
  const all = section.getByRole("link", { name: "View all deals" });
  await all.focus();
  await expect(all).toBeFocused();
  expect(await all.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe("none");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/deals$/);
});

test("live deal on a phone (TM-01): title row with the time left, cards to swipe, no bar", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const section = page.getByTestId("flash-deals");
  await expect(section.getByRole("heading", { level: 2 })).toHaveText(
    /^Flash Deals · \d{2}:\d{2}:\d{2}$/,
  );
  await expect(section.getByTestId("flash-claimed")).toBeHidden();
  await expect(section.getByRole("link", { name: "View all deals" })).toHaveAttribute(
    "href",
    "/deals",
  );
  const grid = section.getByTestId("product-grid");
  expect(await grid.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  // The page itself does not scroll sideways.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});

test("/deals lists every deal product in EN and Bangla; no discount badge when out of stock", async ({
  request,
  page,
}) => {
  await page.goto("/deals");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Flash Deals/);
  await expect(page.locator('meta[name="robots"][content*="noindex"]')).toHaveCount(0);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/deals$/);
  const header = page.getByTestId("deals-header");
  await expect(header).toContainText("6 products at a deal price");
  await expect(header.getByTestId("flash-claimed")).toHaveText("62% claimed · 760 left");
  const cards = page.getByTestId("product-grid").locator("> li");
  await expect(cards).toHaveCount(6);
  const out = page.locator("main ul > li[data-stock=out_of_stock]");
  await expect(out).toHaveCount(1);
  await expect(out).not.toContainText("-20%");
  await expect(cards.first()).toContainText("-20%");

  await page.goto("/bn/deals");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^ফ্ল্যাশ ডিল/);
  const bn = page.getByTestId("deals-header");
  // Latin digits on /bn (owner decision): countdown, claimed text and count.
  await expect(bn.getByTestId("flash-countdown").filter({ visible: true })).toHaveText(
    /\d{2}ঘণ্টা\d{2}মিনিট\d{2}সেকেন্ড/,
  );
  await expect(bn.getByTestId("flash-claimed")).toHaveText("62% বিক্রি হয়েছে · 760টি বাকি");
  await expect(bn).toContainText("6টি পণ্য ডিলের দামে");
  await expect(bn).not.toContainText(/[০-৯]/);
  await expect(page.getByTestId("product-grid").locator("> li")).toHaveCount(6);

  await page.goto("/bn");
  const section = page.getByTestId("flash-deals");
  await expect(section.getByRole("heading", { level: 2, name: "ফ্ল্যাশ ডিল" })).toBeVisible();
  await expect(section.getByRole("link", { name: "সব ডিল দেখুন" })).toHaveAttribute(
    "href",
    "/bn/deals",
  );

  const sitemap = await (await request.get("/sitemaps/pages.xml")).text();
  expect(sitemap).toMatch(/<loc>[^<]+\/deals<\/loc>/);
  expect(await (await request.get("/sitemaps/bn.xml")).text()).toMatch(
    /<loc>[^<]+\/bn\/deals<\/loc>/,
  );
});

test("no quantity entered: the section shows without a claimed bar", async ({ request, page }) => {
  await setDeal(request, { ends_in: 2 * HOUR, products: NO_QUANTITY });
  await page.goto("/");
  const section = page.getByTestId("flash-deals");
  await expect(section).toBeVisible();
  await expect(section.getByTestId("flash-claimed")).toHaveCount(0);
  await expect(section.getByRole("progressbar")).toHaveCount(0);
  await expect(section).not.toContainText(/% claimed/);
  await page.goto("/deals");
  await expect(page.getByTestId("deals-header").getByRole("progressbar")).toHaveCount(0);
});

test("a sold-out product leaves the deal row and sells at its normal price again", async ({
  request,
  page,
}) => {
  // prod_1 (Uniview IPC2101-3MP, list price 2,350): its 10 deal units are ordered.
  const products = IDS.map((id) =>
    id === "prod_1"
      ? { id, quantity: 10, claimed: 10, sold_out: true }
      : id === "prod_2"
        ? { id, quantity: 10, claimed: 5 }
        : { id },
  );
  await setDeal(request, { ends_in: 2 * HOUR, products });
  await page.goto("/");
  const section = page.getByTestId("flash-deals");
  await expect(section).toBeVisible();
  await expect(section.getByText("Uniview IPC2101-3MP IP Camera")).toHaveCount(0);
  await expect(section.getByText("Hikvision IPC2102-4MP IP Camera")).toBeVisible();
  // Its units still count in the bar: 15 of 20.
  await expect(section.getByTestId("flash-claimed")).toHaveText("75% claimed · 5 left");

  await page.goto("/deals");
  await expect(page.getByTestId("deals-header")).toContainText("5 products at a deal price");
  await expect(
    page.getByTestId("product-grid").getByText("Uniview IPC2101-3MP IP Camera"),
  ).toHaveCount(0);

  // Its own page shows the normal price, with no former price.
  await page.goto("/uniview-ipc2101-3mp");
  const main = page.locator("main");
  await expect(main.getByText("৳2,350").filter({ visible: true }).first()).toBeVisible();
  await expect(main.getByText("৳1,880")).toHaveCount(0);
});

test("everything claimed: the bar says so and never shows a zero left", async ({
  request,
  page,
}) => {
  const products = IDS.map((id) => (id === "prod_1" ? { id, quantity: 10, claimed: 10 } : { id }));
  await setDeal(request, { ends_in: 2 * HOUR, products });
  await page.goto("/");
  const claimed = page.getByTestId("flash-deals").getByTestId("flash-claimed");
  await expect(claimed).toHaveText("All claimed");
  await expect(claimed.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");
  await page.goto("/bn/deals");
  await expect(page.getByTestId("deals-header").getByTestId("flash-claimed")).toHaveText(
    "সব বিক্রি হয়ে গেছে",
  );
});

test("at the end time the section goes: in the open page at once, then from the server, no deploy", async ({
  request,
  page,
}) => {
  test.setTimeout(90_000);
  const ENDS_IN = 12;
  await setDeal(request, { ends_in: ENDS_IN, products: WITH_QUANTITY });
  const end = Date.now() + ENDS_IN * 1000;
  await page.goto("/");
  const section = page.getByTestId("flash-deals");
  await expect(section).toBeVisible();
  // The open page hides it when the countdown reaches zero, without a reload.
  await expect(section).toHaveCount(0, { timeout: ENDS_IN * 1000 + 5000 });
  expect(Date.now()).toBeGreaterThanOrEqual(end - 1500);

  // The cached page expires at the end time by itself: nothing revalidates it from outside here.
  await expect
    .poll(
      async () => (await (await request.get("/")).text()).includes('data-testid="flash-deals"'),
      {
        timeout: 40_000,
        intervals: [1000],
      },
    )
    .toBe(false);
  await expect
    .poll(
      async () => (await (await request.get("/deals")).text()).includes("No flash deal right now"),
      {
        timeout: 40_000,
        intervals: [1000],
      },
    )
    .toBe(true);
  await page.goto("/deals");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
});
