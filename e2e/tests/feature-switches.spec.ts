import { createHmac } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { newCustomer, publishTheme, signIn } from "./helpers.ts";

// Shop switches that hide a whole feature (#1430 and the theme switches #1426–#1429): with the
// switch off every entry point is gone and its pages answer 404; on again, everything is back.
// They change the whole shop, so this file runs alone after the other shop-settings projects.
const SECRET = process.env.REVALIDATE_SECRET;
test.skip(
  !process.env.E2E_BASE_URL || !process.env.E2E_MOCK || !SECRET,
  "needs E2E_BASE_URL, E2E_MOCK=1 and REVALIDATE_SECRET",
);
test.describe.configure({ mode: "serial" });

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const OOS = "/dahua-ipc2100-2mp";
const IN_STOCK = "/uniview-ipc2101-3mp";
const LISTING = "/cctv-camera/ip-camera?limit=60";
const newPhone = () => `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

async function revalidateSettings(request: APIRequestContext) {
  const body = JSON.stringify({ tags: ["settings"] });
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

/** Business & legal → Stock → Notify me (#323), on the mock; null = back to the default (on). */
async function setNotifyMe(request: APIRequestContext, on: boolean | null) {
  await request.post(`${MOCK}/__mock/demand`, on === null ? {} : { data: { notify_me: on } });
  await revalidateSettings(request);
}

test.describe("Notify me switch (#1430)", () => {
  test.afterAll(async ({ request }) => {
    await setNotifyMe(request, null);
  });

  const NOTIFY = { "": "Notify me when available", "/bn": "স্টকে এলে জানান" } as const;
  for (const prefix of ["", "/bn"] as const) {
    test(`${prefix || "/en"}: off hides the product page form, card links and account alerts; on brings them back`, async ({
      page,
      request,
    }) => {
      const notifyLink = (p: typeof page) =>
        p.getByTestId("product-grid").locator(`a[href$="#notify"]`);

      await setNotifyMe(request, false);
      const notifyButton = page.locator("main").getByRole("button", { name: NOTIFY[prefix] });
      await page.goto(`${prefix}${OOS}`);
      await expect(page.locator("#notify")).toBeVisible(); // the panel, with Request this product
      await expect(notifyButton).toHaveCount(0);
      await page.goto(`${prefix}/cctv-camera/ip-camera?limit=60`);
      await expect(page.locator('li[data-stock="out_of_stock"]').first()).toBeAttached();
      await expect(notifyLink(page)).toHaveCount(0);
      expect((await page.goto(`${prefix}/account/alerts`))?.status()).toBe(404);

      await setNotifyMe(request, true);
      await page.goto(`${prefix}${OOS}`);
      await expect(notifyButton.first()).toBeVisible();
      await page.goto(`${prefix}/cctv-camera/ip-camera?limit=60`);
      expect(await notifyLink(page).count()).toBeGreaterThan(0);
    });
  }

  test("off: the account menu has no alerts entry; on again it is back", async ({
    page,
    request,
  }) => {
    const phone = newPhone();
    await newCustomer(request, phone);
    await setNotifyMe(request, false);
    await signIn(page, phone, "/account/orders");
    const menu = page.locator("main").getByRole("navigation", { name: "Account menu" });
    await expect(menu.getByRole("link", { name: /My Orders/ })).toBeVisible();
    await expect(menu.getByRole("link", { name: /Stock Alerts/ })).toHaveCount(0);

    await setNotifyMe(request, true);
    await page.reload();
    await expect(menu.getByRole("link", { name: /Stock Alerts/ })).toBeVisible();
  });
});

// Theme & layout switches (issues 1426, 1427). Only the flags are published: everything else
// reads as the build-time look, and `null` goes back to nothing published (both on).
test.describe("Wishlist and compare switches (#1426, #1427)", () => {
  test.afterAll(async ({ request }) => {
    await publishTheme(request, null);
  });

  const header = (page: Page) => page.locator("header").first();

  for (const prefix of ["", "/bn"] as const) {
    test(`${prefix || "/en"}: wishlist off hides the heart everywhere and closes /account/wishlist`, async ({
      page,
      request,
    }) => {
      await publishTheme(request, { flags: { wishlist: false } });
      await page.goto(`${prefix}${IN_STOCK}`);
      await expect(header(page).locator('a[href$="/account/wishlist"]')).toHaveCount(0);
      await expect(
        page.locator("main").getByRole("button", { name: /wishlist|উইশলিস্ট/i }),
      ).toHaveCount(0);
      // Compare is still there.
      await expect(header(page).locator('a[href*="/compare"]').first()).toBeAttached();
      await page.goto(`${prefix}${LISTING}`);
      await expect(page.getByTestId("product-grid").first()).toBeVisible();
      await expect(
        page.getByTestId("product-grid").getByRole("button", { name: /wishlist|উইশলিস্ট/i }),
      ).toHaveCount(0);
      expect((await page.goto(`${prefix}/account/wishlist`))?.status()).toBe(404);

      await publishTheme(request, null);
      await page.goto(`${prefix}${IN_STOCK}`);
      await expect(header(page).locator('a[href$="/account/wishlist"]').first()).toBeAttached();
      await expect(
        page
          .locator("main")
          .getByRole("button", { name: /wishlist|উইশলিস্ট/i })
          .first(),
      ).toBeVisible();
    });

    test(`${prefix || "/en"}: compare off hides the compare buttons and closes /compare`, async ({
      page,
      request,
    }) => {
      await publishTheme(request, { flags: { compare: false } });
      await page.goto(`${prefix}${IN_STOCK}`);
      await expect(header(page).locator('a[href*="/compare"]')).toHaveCount(0);
      await expect(page.locator("main").getByRole("button", { name: /compare|তুলনা/i })).toHaveCount(
        0,
      );
      // The wishlist is still there.
      await expect(header(page).locator('a[href$="/account/wishlist"]').first()).toBeAttached();
      await page.goto(`${prefix}${LISTING}`);
      await expect(page.getByTestId("product-grid").first()).toBeVisible();
      await expect(
        page.getByTestId("product-grid").getByRole("button", { name: /compare|তুলনা/i }),
      ).toHaveCount(0);
      expect((await page.goto(`${prefix}/compare`))?.status()).toBe(404);

      await publishTheme(request, null);
      await page.goto(`${prefix}${IN_STOCK}`);
      await expect(header(page).locator('a[href*="/compare"]').first()).toBeAttached();
      await expect(
        page
          .locator("main")
          .getByRole("button", { name: /compare|তুলনা/i })
          .first(),
      ).toBeVisible();
      expect((await page.goto(`${prefix}/compare`))?.status()).toBe(200);
    });
  }

  test("wishlist off: the account menu has no Wishlist entry; on again it is back", async ({
    page,
    request,
  }) => {
    const phone = newPhone();
    await newCustomer(request, phone);
    await publishTheme(request, { flags: { wishlist: false } });
    await signIn(page, phone, "/account/orders");
    const menu = page.locator("main").getByRole("navigation", { name: "Account menu" });
    await expect(menu.getByRole("link", { name: /My Orders/ })).toBeVisible();
    await expect(menu.getByRole("link", { name: "Wishlist" })).toHaveCount(0);

    await publishTheme(request, null);
    await page.reload();
    await expect(menu.getByRole("link", { name: "Wishlist" })).toBeVisible();
  });
});
