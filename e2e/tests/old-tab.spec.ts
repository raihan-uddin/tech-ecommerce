import { execSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { addFromProductPage, axeViolations, holdScripts, typeArea } from "./helpers.ts";

// Forms of a tab that is older than the last deploy, or without a connection (issue 1847):
// nothing is lost, nothing happens twice, and no page turns into the error page. Mock Store API
// (E2E_MOCK=1). "Old" here: the action's id is changed on its way, so the real server answers that
// it does not know it. The last group swaps the real build under the open tab.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const PRODUCT = "/hikvision-ipc2102-4mp";
const newPhone = () => `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

/** The server does not know the page's actions; `until` a reload, or for good. */
async function oldTab(page: Page, until: "reload" | "forever" = "reload") {
  let old = true;
  await page.route("**/*", async (route) => {
    // Not `framenavigated`: Next's own address change when it starts on the page counts there too.
    if (until === "reload" && route.request().isNavigationRequest()) old = false;
    const id = route.request().headers()["next-action"];
    if (!old || !id) return route.fallback();
    const unknown = id.slice(0, 2) + id.slice(2).replace(/./g, (c) => (c === "0" ? "1" : "0"));
    await route.continue({ headers: { ...route.request().headers(), "next-action": unknown } });
  });
}
/** Set on the page: gone after a reload. */
const mark = (page: Page) => page.evaluate(() => void ((window as { same?: 1 }).same = 1));
const reloaded = (page: Page) => page.evaluate(() => !(window as { same?: 1 }).same);
const addNamed = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
const addButton = (page: Page) => addNamed(page, "Add to Cart");
const count = (page: Page) => page.getByTestId("cart-count").first();
const errorPage = (page: Page) => page.getByRole("heading", { name: "Something went wrong" });

/** By field name, so it fills the Bangla page too; only the area field needs its label. */
async function fillCheckout(page: Page, phone: string, area = "Upazila / Thana") {
  await page.locator("[name=name]").fill("Rahim Ahmed");
  await page.locator("[name=phone]").fill(phone);
  await page.locator("[name=note]").fill("Ring twice");
  await page.locator("[name='address.division']").selectOption("dhaka");
  await page.locator("[name='address.district']").selectOption("dhaka");
  await typeArea(page, area, "Mirpur");
  await page.locator("[name='address.line']").fill("House 12, Road 4, Section 10");
  await page.locator("[name=terms]").check();
}
async function checkFilled(page: Page, phone: string) {
  await expect(page.locator("[name=name]")).toHaveValue("Rahim Ahmed");
  await expect(page.locator("[name=phone]")).toHaveValue(new RegExp(`${phone.slice(1)}$`));
  await expect(page.locator("[name=note]")).toHaveValue("Ring twice");
  await expect(page.locator("[name='address.division']")).toHaveValue("dhaka");
  await expect(page.locator("[name='address.district']")).toHaveValue("dhaka");
  await expect(page.locator("[name='address.line']")).toHaveValue("House 12, Road 4, Section 10");
  await expect(page.locator("[name=terms]")).toBeChecked();
}
const placeOrder = (page: Page) => page.getByRole("button", { name: "Place Order" }).click();
async function orders(page: Page, phone: string) {
  const res = await page.request.get(`${MOCK}/__mock/orders?phone=${phone}`);
  return ((await res.json()) as { orders: unknown[] }).orders.length;
}

test.describe("old tab", () => {
  for (const [prefix, button, notice] of [
    [
      "",
      "Add to Cart",
      "The shop was just updated, so your last step did not go through. Please try again.",
    ],
    [
      "/bn",
      "কার্টে যোগ করুন",
      "ওয়েবসাইটটি এইমাত্র আপডেট হয়েছে, তাই আপনার শেষ কাজটি হয়নি। আবার চেষ্টা করুন।",
    ],
  ] as const) {
    test(`${prefix || "/en"}: Add to Cart loads the page again once, says so, and adds once`, async ({
      page,
    }) => {
      await page.goto(`${prefix}${PRODUCT}`, { waitUntil: "networkidle" });
      await mark(page);
      await oldTab(page);
      const add = addNamed(page, button);
      await add.click();
      await expect(page.getByTestId("toast").filter({ hasText: notice })).toBeVisible();
      expect(await reloaded(page)).toBe(true);
      await expect(count(page)).toHaveCount(0);
      await add.click();
      await expect(count(page)).toHaveAttribute("data-count", "1");
      // The message is for this load only.
      await page.reload();
      await expect(count(page)).toHaveAttribute("data-count", "1");
      await expect(page.getByTestId("toast")).toHaveCount(0);
    });
  }

  test("a second unknown action does not load the page again: the form says it failed", async ({
    page,
  }) => {
    await page.goto(PRODUCT, { waitUntil: "networkidle" });
    await mark(page);
    await oldTab(page, "forever");
    await addButton(page).click();
    await expect(page.getByTestId("toast").filter({ hasText: "just updated" })).toBeVisible();
    expect(await reloaded(page)).toBe(true);
    await mark(page);
    await addButton(page).click();
    await expect(page.getByText("Could not add to cart").first()).toBeVisible();
    expect(await reloaded(page)).toBe(false);
    await expect(count(page)).toHaveCount(0);
  });

  test("Quick view tapped before the page is ready: it opens, and Add to Cart says to try again", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "phones have no Quick view");
    const release = await holdScripts(page);
    await page.goto("/cctv-camera", { waitUntil: "commit" });
    await oldTab(page);
    await page
      .getByRole("button", { name: /^Quick view/ })
      .first()
      .click();
    release();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await mark(page);
    await dialog.getByRole("button", { name: "Add to Cart" }).click();
    await expect(page.getByTestId("toast").filter({ hasText: "just updated" })).toBeVisible();
    expect(await reloaded(page)).toBe(true);
    await expect(dialog).toHaveCount(0);
    await expect(count(page)).toHaveCount(0);
  });

  test("cart: the quantity stays as it was, and changes after the reload", async ({
    page,
    isMobile,
  }) => {
    await addFromProductPage(page, PRODUCT, isMobile);
    await page.goto("/cart", { waitUntil: "networkidle" });
    await mark(page);
    await oldTab(page);
    const more = page.getByRole("button", { name: "Increase quantity" }).first();
    await more.click();
    await expect.poll(() => reloaded(page).catch(() => false)).toBe(true);
    await expect(page.getByText("Subtotal (1 item)")).toBeVisible();
    await page.waitForLoadState("networkidle");
    await more.click();
    await expect(page.getByText("Subtotal (2 items)")).toBeVisible();
  });

  test("sign-in: what was typed stays, and the message offers the reload", async ({ page }) => {
    await page.goto("/account/login", { waitUntil: "networkidle" });
    await mark(page);
    await oldTab(page);
    const phone = page.getByRole("textbox", { name: "Mobile number" });
    const password = page.getByLabel("Password");
    await phone.fill("01712345678");
    await password.fill("a password 1");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const toast = page
      .getByTestId("toast")
      .filter({ hasText: "Anything you typed here will be lost" });
    await expect(toast).toBeVisible();
    await expect(phone).toHaveValue(/1712345678$/);
    await expect(password).toHaveValue("a password 1");
    expect(await reloaded(page)).toBe(false);
    await toast.getByRole("button", { name: "Reload" }).click();
    await expect.poll(() => reloaded(page).catch(() => false)).toBe(true);
  });

  test("load more: nothing was typed, so the message does not speak of it", async ({ page }) => {
    await page.goto("/cctv-camera", { waitUntil: "networkidle" });
    await mark(page);
    await oldTab(page);
    await page.getByTestId("load-more").scrollIntoViewIfNeeded();
    const toast = page.getByTestId("toast").filter({ hasText: "Please reload this page." });
    await expect(toast).toBeVisible();
    await expect(toast).not.toContainText("typed");
    expect(await reloaded(page)).toBe(false);
  });

  test("a page opened from an email's link keeps the link's token for the reload", async ({
    page,
  }) => {
    const token = `s.ok${Date.now()}.${"Ab3_-".repeat(9).slice(0, 43)}`;
    await page.goto(`/email-preferences#token=${token}`, { waitUntil: "networkidle" });
    await expect(page).toHaveURL((u) => !u.hash);
    await mark(page);
    await oldTab(page);
    const stop = page.getByRole("button", { name: "Stop these emails" });
    await stop.click();
    await expect(page.getByTestId("toast").filter({ hasText: "just updated" })).toBeVisible();
    expect(await reloaded(page)).toBe(true);
    await expect(page).toHaveURL((u) => !u.hash);
    await stop.click();
    await expect(page.locator("main").getByRole("status")).toContainText("We will not email you");
  });

  test("checkout: everything that was filled in is back, and one order is placed", async ({
    page,
    isMobile,
  }) => {
    const phone = newPhone();
    await addFromProductPage(page, PRODUCT, isMobile);
    await page.goto("/checkout", { waitUntil: "networkidle" });
    await oldTab(page);
    await fillCheckout(page, phone);
    await placeOrder(page);
    await expect(page.getByText("Your order has not been placed yet")).toBeVisible();
    await checkFilled(page, phone);
    expect(await orders(page, phone)).toBe(0);
    // Nothing of it stays in the browser's storage.
    expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toContain("Rahim");
    await placeOrder(page);
    await expect(page).toHaveURL(/\/order-confirmed/);
    expect(await orders(page, phone)).toBe(1);
  });
});

test.describe("no connection", () => {
  for (const [prefix, button, text] of [
    ["", "Add to Cart", "No answer from the shop. Check your internet connection"],
    ["/bn", "কার্টে যোগ করুন", "দোকান থেকে কোনো উত্তর আসেনি।"],
  ] as const) {
    test(`${prefix || "/en"}: Add to Cart says that no answer came, and works once back online`, async ({
      page,
      context,
    }) => {
      await page.goto(`${prefix}${PRODUCT}`, { waitUntil: "networkidle" });
      await mark(page);
      await context.setOffline(true);
      const add = addNamed(page, button);
      await add.click();
      await expect(page.getByText(text).first()).toBeVisible();
      await expect(add).toBeEnabled();
      await context.setOffline(false);
      await add.click();
      await expect(count(page)).toHaveAttribute("data-count", "1");
      expect(await reloaded(page)).toBe(false);
    });
  }

  test("checkout: the form stays as it was, and the order can be placed once back online", async ({
    page,
    context,
    isMobile,
  }) => {
    const phone = newPhone();
    await addFromProductPage(page, PRODUCT, isMobile);
    await page.goto("/checkout", { waitUntil: "networkidle" });
    await fillCheckout(page, phone);
    await context.setOffline(true);
    await placeOrder(page);
    await expect(page.getByText("Your order may already have been placed")).toBeVisible();
    await expect(page.getByText("We could not place your order")).toHaveCount(0);
    await checkFilled(page, phone);
    await context.setOffline(false);
    await placeOrder(page);
    await expect(page).toHaveURL(/\/order-confirmed/);
    expect(await orders(page, phone)).toBe(1);
  });

  test("cart: the line stays, with a message", async ({ page, context, isMobile }) => {
    await addFromProductPage(page, PRODUCT, isMobile);
    await page.goto("/cart", { waitUntil: "networkidle" });
    await context.setOffline(true);
    await page.getByRole("button", { name: "Increase quantity" }).first().click();
    await expect(page.getByText("Could not update your cart").first()).toBeVisible();
    await expect(page.getByTestId("cart-line")).toHaveCount(1);
    await expect(errorPage(page)).toHaveCount(0);
  });
});

// The server does what was asked, and only its answer never arrives.
/** A page with one item in the cart; the header's count is read once the page's script runs. */
async function openWithOne(page: Page, path: string) {
  await page.goto(path);
  await expect(count(page)).toHaveAttribute("data-count", "1");
}
/** The next action runs on the server; the browser gets nothing (or a 502) back. */
async function loseAnswer(page: Page, how: "cut" | "502" = "cut") {
  let lost = false;
  await page.route("**/*", async (route) => {
    if (lost || !route.request().headers()["next-action"]) return route.fallback();
    lost = true;
    const before = await page.context().cookies();
    await route.fetch({ maxRedirects: 0 });
    // The browser never saw the answer, so it does not have its cookies either.
    await page.context().clearCookies();
    await page.context().addCookies(before);
    if (how === "cut") await route.abort("connectionreset");
    else await route.fulfill({ status: 502, contentType: "text/html", body: "Bad gateway" });
  });
}
test.describe("lost answer", () => {
  const toast = (page: Page, text: string) => page.getByTestId("toast").filter({ hasText: text });

  for (const how of ["cut", "502"] as const) {
    test(`Add to Cart (${how}): the item is in, and the page says so`, async ({
      page,
      isMobile,
    }) => {
      await addFromProductPage(page, PRODUCT, isMobile);
      await openWithOne(page, PRODUCT);
      await loseAnswer(page, how);
      await addButton(page).click();
      await expect(toast(page, "Added to your cart")).toBeVisible();
      await expect(count(page)).toHaveAttribute("data-count", "2");
      await expect(page.getByText("Could not add to cart")).toHaveCount(0);
    });
  }

  test("Quick view: the dialog closes, so the message can be read", async ({ page, isMobile }) => {
    test.skip(isMobile, "phones have no Quick view");
    await addFromProductPage(page, PRODUCT, isMobile);
    await openWithOne(page, "/cctv-camera");
    const photos = page.waitForResponse((r) => !!r.request().headers()["next-action"]);
    await page
      .getByRole("button", { name: /^Quick view/ })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    const add = dialog.getByRole("button", { name: "Add to Cart" });
    // Its photos are an action too, and must not be the one that is lost.
    await photos;
    await loseAnswer(page);
    await add.click();
    await expect(dialog).toHaveCount(0);
    await expect(toast(page, "Added to your cart")).toBeVisible();
  });

  test("Add to Cart: the count cannot be read either, so nothing is claimed", async ({
    page,
    isMobile,
  }) => {
    await addFromProductPage(page, PRODUCT, isMobile);
    await openWithOne(page, PRODUCT);
    await loseAnswer(page);
    await page.route("**/api/cart/summary", (r) => r.abort());
    await addButton(page).click();
    await expect(toast(page, "No answer from the shop")).toBeVisible();
    await expect(page.getByText("Could not add to cart")).toHaveCount(0);
  });

  test("several at once: the cart changed, and the shopper is asked to look", async ({
    page,
    isMobile,
  }) => {
    await addFromProductPage(page, PRODUCT, isMobile);
    await openWithOne(page, "/imou-ipc2114-4mp");
    await loseAnswer(page);
    await page.getByTestId("bought-together").locator("form button[type=submit]").click();
    const changed = toast(page, "your cart has changed");
    await expect(changed).toBeVisible();
    await changed.getByRole("link", { name: "View Cart" }).click();
    await expect(page).toHaveURL(/\/cart$/);
  });

  for (const how of ["cut", "502"] as const) {
    test(`Place Order (${how}): never says that there is no order; pressed again, that one order`, async ({
      page,
      isMobile,
    }) => {
      // Every purchase event this browser would send.
      await page.addInitScript(() => {
        Object.assign(window, {
          __tnGaReady: true,
          gtag: (_: string, name: string) => {
            if (name !== "purchase") return;
            localStorage.setItem("sent", `${localStorage.getItem("sent") ?? ""}${name} `);
          },
        });
      });
      const phone = newPhone();
      await addFromProductPage(page, PRODUCT, isMobile);
      await page.goto("/checkout", { waitUntil: "networkidle" });
      await fillCheckout(page, phone);
      await loseAnswer(page, how);
      await placeOrder(page);
      await expect(page.getByText("Your order may already have been placed")).toBeVisible();
      await expect(page.getByText("We could not place your order")).toHaveCount(0);
      expect(await orders(page, phone)).toBe(1);
      await placeOrder(page);
      await expect(page).toHaveURL(/\/order-confirmed$/);
      await expect(page.getByText("House 12, Road 4, Section 10")).toBeVisible();
      await page.reload();
      await expect(page.getByText("House 12, Road 4, Section 10")).toBeVisible();
      expect(await orders(page, phone)).toBe(1);
      await expect.poll(() => page.evaluate(() => localStorage.getItem("sent"))).toBe("purchase ");
    });
  }

  test("Place Order: another browser with the same cart id gets nothing of the order", async ({
    page,
    browser,
    isMobile,
  }) => {
    const phone = newPhone();
    await addFromProductPage(page, PRODUCT, isMobile);
    await page.goto("/checkout");
    await fillCheckout(page, phone);
    const cart = (await page.context().cookies()).find((c) => c.name === "tn_cart")!;
    await loseAnswer(page);
    await placeOrder(page);
    await expect(page.getByText("Your order may already have been placed")).toBeVisible();

    // A cart of its own first, for a checkout page; then the other browser's cart id.
    const context = await browser.newContext({ baseURL: new URL(page.url()).origin });
    const other = await context.newPage();
    await addFromProductPage(other, PRODUCT, false);
    await other.goto("/checkout");
    await fillCheckout(other, newPhone());
    await context.addCookies([cart]);
    await placeOrder(other);
    await expect(other.getByText("this order was already placed")).toBeVisible();
    expect((await context.cookies()).some((c) => c.name === "tn_order")).toBe(false);
    await expect(other.getByText("House 12, Road 4, Section 10")).toHaveCount(0);
    await context.close();
    expect(await orders(page, phone)).toBe(1);
  });
});

test("Place Order again while the first order is still being placed: never says that it failed", async ({
  page,
  isMobile,
}) => {
  const phone = newPhone();
  await addFromProductPage(page, PRODUCT, isMobile);
  const before = await page.context().cookies();
  const cartId = before.find((c) => c.name === "tn_cart")!.value;
  const slow = `${MOCK}/__mock/carts/${cartId}/slow`;
  await page.request.post(slow, { data: { ms: 6000 } });
  await page.goto("/checkout", { waitUntil: "networkidle" });
  await fillCheckout(page, phone);
  // The connection drops while the order is being placed.
  let dropped = false;
  let first: Promise<unknown> | undefined;
  await page.route("**/*", async (route) => {
    if (dropped || !route.request().headers()["next-action"]) return route.fallback();
    dropped = true;
    first = route.fetch({ maxRedirects: 0 }).catch(() => undefined);
    const completing = async () =>
      ((await (await page.request.get(slow)).json()) as { completing: boolean }).completing;
    await expect.poll(completing).toBe(true);
    await route.abort("connectionreset");
  });
  await placeOrder(page);
  const unsure = page.getByText("Your order may already have been placed");
  await expect(unsure).toBeVisible();
  const answered = page.waitForResponse((r) => !!r.request().headers()["next-action"]);
  await placeOrder(page);
  await (await answered).finished();
  expect(await orders(page, phone)).toBe(0);
  await expect(page.getByRole("button", { name: "Place Order" })).toBeEnabled();
  await expect(unsure).toBeVisible();
  await expect(page.getByText("We could not place your order")).toHaveCount(0);
  await expect.poll(() => orders(page, phone), { timeout: 10_000 }).toBe(1);
  // The browser never saw the first answer, so it does not have its cookies either.
  await first;
  await page.context().clearCookies();
  await page.context().addCookies(before);
  await placeOrder(page);
  await expect(page).toHaveURL(/\/order-confirmed$/);
  expect(await orders(page, phone)).toBe(1);
});

for (const [prefix, slow, button, area] of [
  ["", "This is taking longer than usual. Please keep this page open.", "Place Order", undefined],
  ["/bn", "একটু বেশি সময় লাগছে। অনুগ্রহ করে পেজটি খোলা রাখুন।", "অর্ডার করুন", "উপজেলা / থানা"],
] as const) {
  test(`${prefix || "/"}: an order that takes longer than 5 seconds says so, then it is placed`, async ({
    page,
    isMobile,
  }) => {
    await addFromProductPage(page, PRODUCT, isMobile);
    const cartId = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
    await page.request.post(`${MOCK}/__mock/carts/${cartId}/slow`, { data: { ms: 8000 } });
    await page.goto(`${prefix}/checkout`, { waitUntil: "networkidle" });
    await fillCheckout(page, newPhone(), area);
    const notice = page.getByRole("status").filter({ hasText: slow });
    await expect(notice).toHaveCount(0);
    await page.getByRole("button", { name: button }).click();
    await expect(notice).toBeInViewport({ timeout: 8000 });
    await expect(page).toHaveURL(/\/order-confirmed$/, { timeout: 15_000 });
  });
}

test("lost answer, online payment: pressing again shows the open payment, and one order comes of it", async ({
  page,
  isMobile,
}) => {
  const phone = newPhone();
  await addFromProductPage(page, PRODUCT, isMobile);
  const cartId = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
  const gateway = (state: "unpaid" | "paid") =>
    page.request.post(`${MOCK}/__mock/carts/${cartId}/gateway`, {
      data: { state, gateways: ["bkash"] },
    });
  await gateway("unpaid");
  await page.route("https://sandbox.payment.bkash.com/**", (r) =>
    r.fulfill({ contentType: "text/html", body: "<h1>Pay here</h1>" }),
  );
  await page.goto("/checkout", { waitUntil: "networkidle" });
  const site = new URL(page.url()).origin;
  await fillCheckout(page, phone);
  await page.getByRole("radio", { name: /bKash/ }).check();
  await loseAnswer(page);
  await placeOrder(page);
  await expect(page.getByText("Your order may already have been placed")).toBeVisible();
  expect(await orders(page, phone)).toBe(0);
  await placeOrder(page);
  // The first press opened a payment: that one goes on, no second one (issue 1887).
  const pay = page.getByRole("link", { name: "I have not paid yet: continue to payment" });
  // Who approved a bKash payment may think that it is paid: the way to check it is right there.
  const check = page.getByRole("link", { name: "I have paid: check my payment" });
  const [a, b] = [(await pay.boundingBox())!, (await check.boundingBox())!];
  if (isMobile) expect(b.y - (a.y + a.height)).toBeLessThan(20);
  else expect([b.y, b.height]).toEqual([a.y, a.height]);
  await pay.click();
  await expect(page.getByRole("heading", { name: "Pay here" })).toBeVisible();
  expect(await orders(page, phone)).toBe(0);
  await gateway("paid");
  await page.goto(`${site}/checkout/payment/return`);
  await expect(page).toHaveURL(/\/order-confirmed$/);
  expect(await orders(page, phone)).toBe(1);
});

for (const said of ["paid", "silent"] as const) {
  test(`the way back from the payment page is lost, then Place Order again: ${said}`, async ({
    page,
    isMobile,
  }) => {
    test.setTimeout(60_000);
    const phone = newPhone();
    await addFromProductPage(page, PRODUCT, isMobile);
    const cartId = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
    const gateway = (state: "unpaid" | "paid" | "silent") =>
      page.request.post(`${MOCK}/__mock/carts/${cartId}/gateway`, {
        data: { state, gateways: ["bkash"] },
      });
    await gateway("unpaid");
    let payPages = 0;
    await page.route("https://sandbox.payment.bkash.com/**", (r) => {
      payPages++;
      return r.fulfill({ contentType: "text/html", body: "<h1>Pay here</h1>" });
    });
    await page.goto("/checkout", { waitUntil: "networkidle" });
    await fillCheckout(page, phone);
    await page.getByRole("radio", { name: /bKash/ }).check();
    // The payment is open, and this tab still shows the form. It is then paid elsewhere.
    await loseAnswer(page);
    await placeOrder(page);
    await expect(page.getByText("Your order may already have been placed")).toBeVisible();
    await gateway(said);
    await placeOrder(page);

    const payLink = page.getByRole("link", { name: /continue to payment/ });
    if (said === "silent") {
      const unknown = page.getByText(/We could not find out yet whether your payment went through/);
      for (const path of [null, "/cart", "/checkout"]) {
        if (path) await page.goto(path);
        await expect(unknown).toBeVisible();
        await expect(payLink).toHaveCount(0);
      }
      expect(await axeViolations(page)).toEqual([]);
      expect(await orders(page, phone)).toBe(0);
      // The gateway answers again: just opening checkout is enough.
      await gateway("paid");
      await page.goto("/checkout");
    }
    await expect(page).toHaveURL(/\/order-confirmed$/);
    await expect(payLink).toHaveCount(0);
    expect(await orders(page, phone)).toBe(1);
    expect(payPages).toBe(0);
  });
}

test("checkout: details kept for a reload are gone once another page opens, or when they are old", async ({
  page,
  isMobile,
}) => {
  await addFromProductPage(page, PRODUCT, isMobile);
  // `?kept=<age in ms>`: kept before that page's own scripts run. Written on the page before it,
  // they could be taken there, by a checkout that was still starting.
  await page.addInitScript(() => {
    const age = new URLSearchParams(location.search).get("kept");
    if (age === null) return;
    sessionStorage.setItem("tn-reloaded", "1");
    sessionStorage.setItem(
      "tn-checkout-unsent",
      JSON.stringify({
        at: Date.now() - Number(age),
        details: { name: "Rahim Ahmed", phone: "", email: "" },
      }),
    );
  });
  const kept = () => page.evaluate(() => sessionStorage.getItem("tn-checkout-unsent"));
  const name = page.locator("[name=name]");

  // Opened by a link or the address bar: deleted and not shown (issue 2106). The details are
  // also written when the shopper leaves for another website, so only a page that the browser
  // says was loaded again may show them.
  await page.goto("/checkout?kept=0");
  await expect.poll(kept).toBeNull();
  await expect(name).toHaveValue("");
  // Loaded again, as an old page does by itself: shown, once.
  await page.reload();
  await expect(name).toHaveValue("Rahim Ahmed");
  expect(await kept()).toBeNull();

  await page.goto(`/checkout?kept=${3 * 60_000}`);
  await page.reload();
  await expect.poll(kept).toBeNull();
  await expect(name).toHaveValue("");

  await page.goto("/cart?kept=0");
  await expect.poll(kept).toBeNull();
});

// Two real builds of the same client (e2e/README.md "Swapping the build"). The command swaps the
// one that is served and returns when it answers. E2E_SWAP_KEY says whether both builds were made
// with the same key.
test.describe("the build is swapped under the open tab", () => {
  const swap = () => execSync(process.env.E2E_SWAP_CMD!, { stdio: "ignore", timeout: 60_000 });
  const sameKey = process.env.E2E_SWAP_KEY === "same";
  test.skip(!process.env.E2E_SWAP_CMD, "needs two builds: E2E_SWAP_CMD and E2E_SWAP_KEY");
  test.describe.configure({ mode: "serial" });

  test("Add to Cart", async ({ page }) => {
    await page.goto(PRODUCT, { waitUntil: "networkidle" });
    swap();
    await addButton(page).click();
    if (!sameKey) {
      await expect(page.getByTestId("toast").filter({ hasText: "just updated" })).toBeVisible();
      await expect(count(page)).toHaveCount(0);
      await addButton(page).click();
    }
    // With the same key the first tap adds. Next may then load the page again by itself, since its
    // data comes from another build: still one item, and nothing to tap again.
    await expect(count(page)).toHaveAttribute("data-count", "1");
    await page.goto("/cart");
    await expect(page.getByText("Subtotal (1 item)")).toBeVisible();
    await expect(page.getByTestId("toast").filter({ hasText: "just updated" })).toHaveCount(0);
  });

  test("checkout", async ({ page, isMobile }) => {
    const phone = newPhone();
    await addFromProductPage(page, PRODUCT, isMobile);
    await page.goto("/checkout", { waitUntil: "networkidle" });
    await fillCheckout(page, phone);
    swap();
    await placeOrder(page);
    if (!sameKey) {
      await expect(page.getByText("Your order has not been placed yet")).toBeVisible();
      await checkFilled(page, phone);
      await placeOrder(page);
    }
    await expect(page).toHaveURL(/\/order-confirmed/);
    expect(await orders(page, phone)).toBe(1);
  });
});
