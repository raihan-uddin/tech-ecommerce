import { createHmac } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { axeViolations } from "./helpers.ts";

// Campaign pages and the offers hub (issues 242-244; F-53 252:61884, M30 137:2009, F-08
// 252:43475). Campaigns and the flash deal are shop-wide states of the mock Store API
// (POST /__mock/campaigns, /__mock/flash-deal), so this file runs serially after every other
// project and puts "none" back at the end.
const SECRET = process.env.REVALIDATE_SECRET;
test.skip(
  !process.env.E2E_BASE_URL || !process.env.E2E_MOCK || !SECRET,
  "needs E2E_BASE_URL, E2E_MOCK=1 and REVALIDATE_SECRET",
);
test.describe.configure({ mode: "serial" });

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const HOUR = 3600;
const DAY = 24 * HOUR;

type Row = {
  slug: string;
  title: { en: string; bn: string };
  starts_in: number;
  ends_in: number;
  category?: string;
  products?: string[];
  intro?: { en?: string; bn?: string };
  terms?: { en?: string; bn?: string };
};

const LIVE: Row = {
  slug: "secure-home-before-eid",
  title: { en: "Secure your home before Eid", bn: "ঈদের আগে বাড়ি সুরক্ষিত করুন" },
  intro: { en: "Wi-Fi cameras you can watch from your phone while you travel." },
  terms: { en: "Prices as shown on each product. Stock is limited to what the shop has." },
  starts_in: -HOUR,
  ends_in: 3 * DAY,
  category: "ip-camera",
};
const ENDED: Row = {
  slug: "winter-nights",
  title: { en: "Winter nights", bn: "শীতের রাত" },
  starts_in: -10 * DAY,
  ends_in: -DAY,
  category: "nvr",
};
const UPCOMING: Row = {
  slug: "ramadan-nights",
  title: { en: "Ramadan nights", bn: "রমজানের রাত" },
  starts_in: 5 * DAY,
  ends_in: 20 * DAY,
  category: "nvr",
};

async function revalidate(request: APIRequestContext) {
  const body = JSON.stringify({ tags: ["settings", "listing"] });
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

/** Sets the mock shop's campaigns and flash deal (none by default). */
async function setShop(
  request: APIRequestContext,
  campaigns: Row[],
  deal: { ends_in: number; products: { id: string }[] } | null = null,
) {
  await request.post(`${MOCK}/__mock/campaigns`, campaigns.length ? { data: { campaigns } } : {});
  await request.post(`${MOCK}/__mock/flash-deal`, deal ? { data: deal } : {});
  await revalidate(request);
}

/** A sellable IP camera in the mock shop. */
async function ipCamera(request: APIRequestContext): Promise<{ id: string; handle: string }> {
  const res = await request.get(`${MOCK}/store/products?category_id[0]=pcat_ip-camera&limit=50`);
  const { products } = (await res.json()) as {
    products: {
      id: string;
      handle: string;
      stock_state?: string;
      variants: { price_info?: { call_for_price?: boolean } }[];
    }[];
  };
  const p = products.find(
    (x) => x.stock_state === "in" && !x.variants[0]?.price_info?.call_for_price,
  );
  expect(p, "a sellable IP camera in the mock").toBeTruthy();
  return p!;
}

/** Handles of the mock's IP cameras whose price is below their own (a card price). */
async function reducedHandles(request: APIRequestContext): Promise<string[]> {
  const res = await request.get(`${MOCK}/store/products?category_id[0]=pcat_ip-camera&limit=50`);
  const { products } = (await res.json()) as {
    products: {
      handle: string;
      variants: {
        calculated_price?: { calculated_amount: number; original_amount: number } | null;
      }[];
    }[];
  };
  return products
    .filter((p) =>
      p.variants.some(
        (v) =>
          v.calculated_price &&
          v.calculated_price.original_amount > v.calculated_price.calculated_amount,
      ),
    )
    .map((p) => p.handle);
}

const robots = (page: Page) => page.locator('meta[name="robots"]');
const NOINDEX = 'meta[name="robots"][content*="noindex"]';
const itemList = async (page: Page) => {
  for (const s of await page.locator('script[type="application/ld+json"]').allTextContents()) {
    const data = JSON.parse(s) as { "@type"?: string };
    if (data["@type"] === "ItemList")
      return data as {
        itemListElement: { item: { url: string; offers: Record<string, unknown> } }[];
      };
  }
  return null;
};

test.afterAll(async ({ request }) => {
  await setShop(request, []);
  for (const path of [
    "/offers",
    "/bn/offers",
    `/campaign/${LIVE.slug}`,
    "/sitemaps/pages.xml",
    "/sitemaps/bn.xml",
  ]) {
    await request.get(path);
  }
});

test("nothing running: the hub says so, is noindex and out of the sitemap; an unknown campaign is a 404", async ({
  request,
  page,
}) => {
  await setShop(request, []);
  await page.goto("/offers");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Offers & Deals");
  await expect(page.getByTestId("offers-empty")).toBeVisible();
  await expect(page.getByTestId("offer-card")).toHaveCount(0);
  await expect(robots(page)).toHaveAttribute("content", /noindex/);
  const sitemap = await (await request.get("/sitemaps/pages.xml")).text();
  expect(sitemap).not.toContain("/offers");
  expect(sitemap).not.toContain("/campaign/");
  expect((await request.get("/campaign/no-such-campaign")).status()).toBe(404);
});

test("live campaign: hero with countdown, real products, Offer markup with priceValidUntil only on a sale price", async ({
  request,
  page,
}) => {
  const onSale = await ipCamera(request);
  await setShop(request, [LIVE], { ends_in: 2 * DAY, products: [{ id: onSale.id }] });
  const res = await page.goto(`/campaign/${LIVE.slug}`);
  expect(res?.status()).toBe(200);
  const hero = page.getByTestId("campaign-hero");
  await expect(hero).toHaveAttribute("data-state", "live");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(LIVE.title.en);
  await expect(hero.getByText(LIVE.intro!.en!)).toBeVisible();
  await expect(page.getByTestId("campaign-countdown")).toBeVisible();
  await expect(page.getByTestId("campaign-ended")).toHaveCount(0);
  await expect(page.getByTestId("product-grid")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Terms & conditions" })).toBeVisible();
  await expect(page.locator(NOINDEX)).toHaveCount(0);
  expect(await axeViolations(page)).toEqual([]);

  const list = await itemList(page);
  expect(list).not.toBeNull();
  const sale = list!.itemListElement.find((e) => e.item.url.endsWith(`/${onSale.handle}`));
  expect(sale?.item.offers.priceValidUntil).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  // Every other product: an end date only where the Store API prices it under its own price.
  const reduced = await reducedHandles(request);
  const plain = list!.itemListElement.filter(
    (e) => e !== sale && !reduced.some((h) => e.item.url.endsWith(`/${h}`)),
  );
  expect(plain.length).toBeGreaterThan(0);
  for (const e of plain) expect(e.item.offers).not.toHaveProperty("priceValidUntil");

  await page.goto(`/bn/campaign/${LIVE.slug}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(LIVE.title.bn);
  // The intro has no Bangla text: nothing in English instead.
  await expect(page.getByText(LIVE.intro!.en!)).toHaveCount(0);

  const sitemap = await (await request.get("/sitemaps/pages.xml")).text();
  expect(sitemap).toContain(`/campaign/${LIVE.slug}`);
  expect(sitemap).toContain("/offers");
});

test("the hub lists what runs: banner with countdown, offer cards, type tabs, hot deals", async ({
  request,
  page,
}) => {
  const onSale = await ipCamera(request);
  await setShop(request, [LIVE, ENDED, UPCOMING], {
    ends_in: 2 * DAY,
    products: [{ id: onSale.id }],
  });
  await page.goto("/offers");
  const banner = page.getByTestId("offers-banner");
  await expect(banner.getByRole("heading", { level: 2 })).toHaveText(LIVE.title.en);
  await expect(banner.getByTestId("campaign-countdown")).toBeVisible();
  await expect(page.locator(NOINDEX)).toHaveCount(0);
  expect(await axeViolations(page)).toEqual([]);
  // Live only: the ended and upcoming campaigns are not offers.
  const panel = page.getByRole("tabpanel");
  await expect(panel.getByTestId("offer-card")).toHaveCount(2);
  await expect(page.getByText(ENDED.title.en)).toHaveCount(0);
  await expect(page.getByText(UPCOMING.title.en)).toHaveCount(0);

  await page.getByRole("tab", { name: "Campaigns" }).click();
  await expect(page.getByRole("tabpanel").getByTestId("offer-card")).toHaveCount(1);
  await expect(page.getByRole("tabpanel").getByTestId("offer-card")).toHaveAttribute(
    "data-kind",
    "campaign",
  );
  // Keyboard: arrows move between the type tabs.
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "All offers (2)" })).toBeFocused();
  await expect(page.getByRole("heading", { name: "Today's Hot Deals" })).toBeVisible();

  await page
    .getByRole("tabpanel")
    .getByRole("link", { name: `View details: ${LIVE.title.en}` })
    .click();
  await expect(page).toHaveURL(new RegExp(`/campaign/${LIVE.slug}$`));
});

test("ended campaign keeps its URL: ended banner, no countdown, link to current offers", async ({
  request,
  page,
}) => {
  await setShop(request, [ENDED]);
  const res = await page.goto(`/campaign/${ENDED.slug}`);
  expect(res?.status()).toBe(200);
  await expect(page.getByTestId("campaign-hero")).toHaveAttribute("data-state", "ended");
  const ended = page.getByTestId("campaign-ended");
  await expect(ended).toContainText("This campaign has ended");
  await expect(page.getByTestId("campaign-countdown")).toHaveCount(0);
  await expect(page.locator(NOINDEX)).toHaveCount(0);
  expect(await axeViolations(page)).toEqual([]);
  await ended.getByRole("link", { name: "See current offers" }).click();
  await expect(page).toHaveURL(/\/offers$/);
  await expect(page.getByTestId("offers-empty")).toBeVisible();
});

test("upcoming campaign: noindex, says when it starts, no countdown, not in the sitemap", async ({
  request,
  page,
}) => {
  await setShop(request, [UPCOMING]);
  await page.goto(`/campaign/${UPCOMING.slug}`);
  await expect(page.getByTestId("campaign-hero")).toHaveAttribute("data-state", "upcoming");
  await expect(page.getByTestId("campaign-upcoming")).toBeVisible();
  await expect(page.getByTestId("campaign-countdown")).toHaveCount(0);
  await expect(robots(page)).toHaveAttribute("content", /noindex/);
  const sitemap = await (await request.get("/sitemaps/pages.xml")).text();
  expect(sitemap).not.toContain(`/campaign/${UPCOMING.slug}`);
});
