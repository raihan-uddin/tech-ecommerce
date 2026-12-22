import { createHmac } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

// Out-of-stock settings (issue 817), each on and off, desktop and phone, EN and বাংলা:
// - where category and brand pages put sold-out products: last (default), natural or hidden;
//   hidden products still open from their link and still show in search;
// - "N people are waiting for this" on a sold-out product page.
// A product's own low-stock level only changes the stock state the API sends: the backend
// integration tests cover it (out-of-stock-settings.spec.ts there).
// Mutates shop-wide settings on the mock Store API, so this file runs alone, last.
const SECRET = process.env.REVALIDATE_SECRET;
test.skip(
  !process.env.E2E_BASE_URL || !process.env.E2E_MOCK || !SECRET,
  "needs E2E_BASE_URL, E2E_MOCK=1 and REVALIDATE_SECRET",
);
test.describe.configure({ mode: "serial" });

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
/** A sold-out IP camera in the mock catalogue (`prod_0`). */
const SOLD_OUT = { id: "prod_0", path: "/dahua-ipc2100-2mp" };
const LIST = "/cctv-camera/ip-camera?sort=price_asc&limit=60";

async function revalidate(request: APIRequestContext, tags: string[]) {
  const body = JSON.stringify({ tags });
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

async function setListing(request: APIRequestContext, mode: "last" | "natural" | "hide") {
  await request.post(`${MOCK}/__mock/listing`, { data: { out_of_stock: mode } });
  await revalidate(request, ["settings", "listing"]);
}

async function setWaiting(request: APIRequestContext, count: number | null) {
  await request.post(`${MOCK}/__mock/waiting`, { data: { product: SOLD_OUT.id, count } });
  await revalidate(request, [`product:${SOLD_OUT.path.slice(1)}`]);
}

/** Stock and price of each card, in page order (the first amount is the price). */
async function cards(page: Page) {
  return page
    .getByTestId("product-grid")
    .locator(":scope > li")
    .evaluateAll((els) =>
      els.map((e) => ({
        stock: e.getAttribute("data-stock"),
        price: Number(/৳([\d,]+)/.exec(e.textContent ?? "")?.[1]?.replace(/,/g, "") ?? NaN),
      })),
    );
}

/** The listing's product count: "(N)" by the title on phones, "N products" under it on desktop. */
async function shownTotal(page: Page, isMobile: boolean) {
  const text = isMobile
    ? await page.getByTestId("listing-count").textContent()
    : await page
        .locator("p", { hasText: /^\d+(?: products?|টি পণ্য)$/ })
        .first()
        .textContent();
  return Number(/\d+/.exec(text ?? "")?.[0]);
}

test.afterAll(async ({ request }) => {
  await request.post(`${MOCK}/__mock/listing`, {});
  await request.post(`${MOCK}/__mock/waiting`, {});
  await revalidate(request, ["settings", "listing", `product:${SOLD_OUT.path.slice(1)}`]);
  // The other storefront processes CI starts from the same build (with the index, and the bulk
  // one) share this one's data cache on disk but not its revalidated tags: they would keep reading
  // the `hide` settings this file wrote. Render here again, so the shared entries hold the default.
  for (const path of [
    "/",
    LIST,
    `/bn${LIST}`,
    "/brand/dahua",
    SOLD_OUT.path,
    `/bn${SOLD_OUT.path}`,
  ]) {
    expect((await request.get(path)).status(), path).toBe(200);
  }
  const settings = await request.get(`${MOCK}/store/settings/storefront`);
  expect((await settings.json()).storefront.listing).toEqual({ out_of_stock: "last" });
});

for (const vp of [
  { name: "desktop", width: 1440, height: 900, isMobile: false },
  { name: "mobile", width: 390, height: 844, isMobile: true },
]) {
  test.describe(vp.name, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
    });

    for (const prefix of ["", "/bn"]) {
      const lang = prefix ? "bn" : "en";

      test(`listing order last (the default), ${lang}: sold out after the rest`, async ({
        page,
        request,
      }) => {
        await setListing(request, "last");
        await page.goto(`${prefix}${LIST}`);
        const list = await cards(page);
        const firstOut = list.findIndex((c) => c.stock === "out_of_stock");
        expect(firstOut).toBeGreaterThan(0);
        expect(list.slice(firstOut).every((c) => c.stock === "out_of_stock")).toBe(true);
        expect(await shownTotal(page, vp.isMobile)).toBe(list.length);
      });

      test(`listing order natural, ${lang}: the price order alone`, async ({ page, request }) => {
        await setListing(request, "natural");
        await page.goto(`${prefix}${LIST}`);
        const list = await cards(page);
        // The cheapest camera is sold out: first now, not last.
        expect(list[0]!.stock).toBe("out_of_stock");
        const prices = list.map((c) => c.price).filter((p) => !Number.isNaN(p));
        expect(prices).toEqual([...prices].sort((a, b) => a - b));
        expect(await shownTotal(page, vp.isMobile)).toBe(list.length);
      });

      test(`hide, ${lang}: not in category or brand pages or their counts; still by link and search`, async ({
        page,
        request,
      }) => {
        await setListing(request, "last");
        await page.goto(`${prefix}${LIST}`);
        const all = await cards(page);
        const buyable = all.filter((c) => c.stock !== "out_of_stock").length;
        expect(buyable).toBeLessThan(all.length);

        await setListing(request, "hide");
        await page.goto(`${prefix}${LIST}`);
        const shown = await cards(page);
        expect(shown.some((c) => c.stock === "out_of_stock")).toBe(false);
        expect(shown).toHaveLength(buyable);
        expect(await shownTotal(page, vp.isMobile)).toBe(buyable); // the count is exact

        await page.goto(`${prefix}/brand/dahua`);
        await expect(page.getByTestId("product-grid").first()).toBeVisible();
        await expect(
          page.locator('[data-testid="product-grid"] li[data-stock="out_of_stock"]'),
        ).toHaveCount(0);

        // Still reachable from its link and from search.
        const res = await page.goto(`${prefix}${SOLD_OUT.path}`);
        expect(res?.status()).toBe(200);
        await page.goto(`${prefix}/search?q=dahua`);
        await expect(page.locator(`a[href$="${SOLD_OUT.path}"]`).first()).toBeAttached();
      });
    }

    test("waiting count: shown when the shop shows one, in English and বাংলা; gone when off", async ({
      page,
      request,
    }) => {
      await setWaiting(request, 7);
      await page.goto(SOLD_OUT.path);
      await expect(page.getByTestId("waiting-count").first()).toHaveText(
        "7 people are waiting for this",
      );
      await page.goto(`/bn${SOLD_OUT.path}`);
      await expect(page.getByTestId("waiting-count").first()).toHaveText(
        "7জন এই পণ্যের অপেক্ষায় আছেন",
      );

      await setWaiting(request, null); // off, or fewer people than the shop's minimum
      for (const path of [SOLD_OUT.path, `/bn${SOLD_OUT.path}`]) {
        await page.goto(path);
        await expect(page.locator("#notify")).toBeVisible();
        await expect(page.getByTestId("waiting-count")).toHaveCount(0);
      }
    });
  });
}
