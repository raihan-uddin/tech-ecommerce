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
  await revalidateTags(request, ["settings"]);
}

async function revalidateTags(request: APIRequestContext, list: string[]) {
  const body = JSON.stringify({ tags: list });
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

  test("off: the account menu has no alerts entry and the dashboard no alerts panel; on again both are back", async ({
    page,
    request,
  }) => {
    const phone = newPhone();
    const token = await newCustomer(request, phone);
    // An alert of their own, so the dashboard has a panel to show (issue 789).
    await request.post(`${MOCK}/store/demand/alerts`, {
      headers: { authorization: `Bearer ${token}` },
      data: { variant_id: "variant_0", email: `p${phone}@example.test`, locale: "en" },
    });
    await setNotifyMe(request, false);
    await signIn(page, phone, "/account/orders");
    const menu = page.locator("main").getByRole("navigation", { name: "Account menu" });
    await expect(menu.getByRole("link", { name: /My Orders/ })).toBeVisible();
    await expect(menu.getByRole("link", { name: /Stock Alerts/ })).toHaveCount(0);
    await page.goto("/account");
    await expect(page.locator("main").getByRole("heading", { level: 1 })).toBeAttached();
    await expect(page.getByTestId("alerts-panel")).toHaveCount(0);

    await setNotifyMe(request, true);
    await page.goto("/account/orders");
    await expect(menu.getByRole("link", { name: /Stock Alerts/ })).toBeVisible();
    await page.goto("/account");
    await expect(page.getByTestId("alerts-panel")).toBeVisible();
  });
});

/** Business & legal → Stock → Product requests (#323, #1431), on the mock; null = the default (on). */
async function setProductRequests(request: APIRequestContext, on: boolean | null) {
  await request.post(
    `${MOCK}/__mock/demand`,
    on === null ? {} : { data: { product_requests: on } },
  );
  await revalidateSettings(request);
}

test.describe("Request product switch (#1431)", () => {
  test.afterAll(async ({ request }) => {
    await setProductRequests(request, null);
  });

  const NO_RESULTS = "/search?q=zzqx-unknown";
  // Every opener of the form is a button with "Request" in its name ("অনুরোধ" on /bn), or the
  // product page's "Bulk price" box (desktop).
  const REQUEST = /request|অনুরোধ|bulk price|বাল্ক দাম/i;
  const NOTIFY = { "": "Notify me when available", "/bn": "স্টকে এলে জানান" } as const;
  for (const prefix of ["", "/bn"] as const) {
    test(`${prefix || "/en"}: off hides the product page, bulk price and search openers; on brings them back`, async ({
      page,
      request,
    }) => {
      const openers = page.getByRole("button", { name: REQUEST });
      const pages = [`${prefix}${OOS}`, `${prefix}${IN_STOCK}`, `${prefix}${NO_RESULTS}`];

      await setProductRequests(request, false);
      for (const path of pages) {
        await page.goto(path);
        await expect(page.locator("main h1, main h2").first(), path).toBeVisible();
        await expect(openers, path).toHaveCount(0);
      }
      // Notify me is its own switch: the out-of-stock panel keeps it.
      await page.goto(`${prefix}${OOS}`);
      await expect(
        page.locator("main").getByRole("button", { name: NOTIFY[prefix] }).first(),
      ).toBeVisible();

      await setProductRequests(request, true);
      for (const path of pages) {
        await page.goto(path);
        await expect(openers.first(), path).toBeVisible();
      }
    });
  }

  test("off: the account's quotations page has no Request New Quote; on again it is back", async ({
    page,
    request,
  }) => {
    const phone = newPhone();
    await newCustomer(request, phone);
    await setProductRequests(request, false);
    await signIn(page, phone, "/account/quotations");
    const main = page.locator("main");
    await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(main.getByRole("button", { name: REQUEST })).toHaveCount(0);

    await setProductRequests(request, true);
    await page.goto("/account/quotations");
    await expect(main.getByRole("button", { name: "Request New Quote" })).toBeVisible();
  });

  test("off: a form opened before the switch is refused, and so is the store route; on again both accept", async ({
    page,
    request,
  }) => {
    const send = (name: string) =>
      request.post(`${MOCK}/store/demand/requests`, {
        data: { product_text: "PoE switch", quantity: 1, name, phone: newPhone(), locale: "en" },
      });
    const fill = async () => {
      await page.goto(NO_RESULTS);
      await page.getByRole("button", { name: "Request this product" }).click();
      const dialog = page.getByRole("dialog", { name: "Request this product" });
      await dialog.getByRole("textbox", { name: /Your name/ }).fill("Karim Ahmed");
      await dialog.getByRole("textbox", { name: /Mobile number/ }).fill("01700000000");
      return dialog;
    };

    await setProductRequests(request, true);
    const stale = await fill();
    await setProductRequests(request, false);
    await stale.getByRole("button", { name: "Send request" }).click();
    await expect(
      stale.getByText("Could not send right now. Please try again or call us."),
    ).toBeVisible();
    await expect(stale.getByText("Request received")).toHaveCount(0);
    expect((await send("Karim Ahmed")).status()).toBe(400);

    await setProductRequests(request, true);
    expect((await send("Karim Ahmed")).status()).toBe(201);
    const open = await fill();
    await open.getByRole("button", { name: "Send request" }).click();
    await expect(open.getByText("Request received")).toBeVisible();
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
      // A list kept from before: no compare tray either (issue 152).
      await page.evaluate(() => localStorage.setItem("tn_compare", '["prod_1","prod_2"]'));
      await page.goto(`${prefix}${LISTING}`);
      await expect(page.getByTestId("product-grid").first()).toBeVisible();
      await expect(
        page.getByTestId("product-grid").getByRole("button", { name: /compare|তুলনা/i }),
      ).toHaveCount(0);
      await expect(page.getByTestId("compare-tray")).toHaveCount(0);
      expect((await request.get("/api/compare?ids=prod_1")).status()).toBe(404);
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

// Reviews and questions (issues 1428, 1429). The mock product SEEDED gets one approved review and
// one answered question, then each switch is published off and on again.
test.describe("Reviews and Q&A switches (#1428, #1429)", () => {
  const SEEDED = "prod_23";
  let path = "";

  test.beforeAll(async ({ request }) => {
    const res = await request.get(`${MOCK}/store/products?id=${SEEDED}`);
    const handle = ((await res.json()) as { products: { handle: string }[] }).products[0]!.handle;
    path = `/${handle}`;
    await request.post(`${MOCK}/__mock/reviews/seed`, {
      data: {
        product_id: SEEDED,
        reviews: [
          { rating: 5, author: "Tanvir A.", text: "Colour picture at night is excellent." },
        ],
        questions: [{ question: "Does it work with a Dahua NVR?", answer: "Yes, over ONVIF." }],
      },
    });
    await revalidateTags(request, [`product:${handle}`]);
  });

  test.afterAll(async ({ request }) => {
    await request.post(`${MOCK}/__mock/reviews/reset`, { data: { product_id: SEEDED } });
    await publishTheme(request, null);
  });

  async function productLd(page: Page) {
    const blocks = await page.locator('main script[type="application/ld+json"]').allTextContents();
    return blocks
      .map((b) => JSON.parse(b) as Record<string, unknown>)
      .find((b) => b["@type"] === "Product");
  }

  for (const prefix of ["", "/bn"] as const) {
    test(`${prefix || "/en"}: reviews off drops the rating, the tab and AggregateRating; Q&A stays`, async ({
      page,
      request,
    }) => {
      await publishTheme(request, { flags: { reviews: false } });
      await page.goto(`${prefix}${path}`);
      await expect(page.getByTestId("questions-panel")).toBeAttached();
      await expect(page.getByTestId("reviews-panel")).toHaveCount(0);
      await expect(page.getByTestId("rating-row").getByRole("img")).toHaveCount(0);
      const ld = await productLd(page);
      expect(ld).toBeTruthy();
      expect(ld).not.toHaveProperty("aggregateRating");
      expect(ld).not.toHaveProperty("review");

      await publishTheme(request, null);
      await page.goto(`${prefix}${path}`);
      await expect(page.getByTestId("reviews-panel")).toBeAttached();
      await expect(page.getByTestId("rating-row").getByRole("img")).toHaveCount(1);
      expect(await productLd(page)).toHaveProperty("aggregateRating");
    });

    test(`${prefix || "/en"}: Q&A off drops the Questions tab and count; reviews stay`, async ({
      page,
      request,
    }) => {
      await publishTheme(request, { flags: { qna: false } });
      await page.goto(`${prefix}${path}`);
      await expect(page.getByTestId("reviews-panel")).toBeAttached();
      await expect(page.getByTestId("questions-panel")).toHaveCount(0);
      await expect(page.getByTestId("rating-row").getByRole("link")).toHaveCount(1); // reviews only
      expect(await productLd(page)).toHaveProperty("aggregateRating");

      await publishTheme(request, null);
      await page.goto(`${prefix}${path}`);
      await expect(page.getByTestId("questions-panel")).toBeAttached();
      await expect(page.getByTestId("rating-row").getByRole("link")).toHaveCount(2);
    });
  }

  test("compare page: reviews off drops the rating row", async ({ page, request }) => {
    await publishTheme(request, { flags: { reviews: false } });
    await page.goto(`/compare?ids=${SEEDED}`);
    await expect(page.locator("main")).not.toContainText("Rating");
    await publishTheme(request, null);
    await page.goto(`/compare?ids=${SEEDED}`);
    await expect(page.locator("main").getByText("Rating", { exact: true }).first()).toBeAttached();
  });
});

// Issue 2529: a publish that opens or closes pages sends `theme-switches` along, as the backend
// does (`themeTags`), so the very first visit has the new state. Pages are opened before each
// publish, so the shop has an old copy of the theme it could answer from.
test.describe("Package builder switch (#2529)", () => {
  const SWITCHED = ["theme", "theme-switches"];
  const theme = (on: boolean, more = {}) => ({ flags: { package_builder: on }, ...more });

  test.afterAll(({ request }) => publishTheme(request, null, SWITCHED));

  for (const prefix of ["", "/bn"] as const) {
    const pages = ["", "/cctv", "/quick-quote"].map((p) => `${prefix}/package-builder${p}`);
    const home = prefix || "/";

    for (const path of pages) {
      test(`${path}: there on the first visit after on, gone on the first after off`, async ({
        request,
      }) => {
        const status = async () => (await request.get(path)).status();
        await publishTheme(request, theme(false), SWITCHED);
        expect(await status()).toBe(404);
        for (const on of [true, false, true, false]) {
          await publishTheme(request, theme(on), SWITCHED);
          expect(await status(), on ? "switched on" : "switched off").toBe(on ? 200 : 404);
        }
      });
    }

    test(`${home}: the links to the builder come and go at once`, async ({ request }) => {
      const linked = async () =>
        (await (await request.get(home)).text()).includes(`href="${prefix}/package-builder`);
      await publishTheme(request, theme(false), SWITCHED);
      expect(await linked()).toBe(false);
      for (const on of [true, false]) {
        await publishTheme(request, theme(on), SWITCHED);
        expect(await linked(), on ? "switched on" : "switched off").toBe(on);
      }
    });

    test(`${pages[1]}: publishes in a row, the last one only of the look`, async ({ request }) => {
      await publishTheme(request, theme(false), SWITCHED);
      expect((await request.get(pages[1]!)).status()).toBe(404);
      for (const on of [true, false, true]) await publishTheme(request, theme(on), SWITCHED);
      await publishTheme(request, theme(true, { hero: "b" }), ["theme"]);
      expect((await request.get(pages[1]!)).status()).toBe(200);
    });
  }
});
