import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { axeViolations } from "./helpers.ts";

// Warranty & Service /account/warranty (issue 925, owner 21 Dec): the products of the customer's
// delivered orders that carry a warranty, counted from the delivery day, with Claim going to the
// contact form. On the mock Store API (E2E_MOCK=1): every fixture product has a 12-month warranty
// except variant_17 (no content at all). EN and /bn; desktop and mobile (playwright projects).
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const PASSWORD = `camera-${"pass"}1`;
const newPhone = () => `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
const DAY = 86_400_000;

type Json = Record<string, unknown>;

async function customer(request: APIRequestContext, phone: string) {
  const reg = await request.post(`${MOCK}/auth/customer/phonepass/register`, {
    data: { phone, password: PASSWORD },
  });
  const { token } = (await reg.json()) as { token: string };
  await request.post(`${MOCK}/store/customers`, {
    headers: { authorization: `Bearer ${token}` },
    data: { first_name: "Karim", last_name: "Ahmed" },
  });
  const login = await request.post(`${MOCK}/auth/customer/phonepass`, {
    data: { identifier: phone, password: PASSWORD },
  });
  return ((await login.json()) as { token: string }).token;
}

/** An order of these variants placed as the customer, then delivered `daysAgo` (null: shipped). */
async function order(
  request: APIRequestContext,
  token: string,
  variants: string[],
  daysAgo: number | null,
) {
  const post = async (path: string, data: Json = {}) =>
    (await (
      await request.post(`${MOCK}${path}`, { data, headers: { authorization: `Bearer ${token}` } })
    ).json()) as Json;
  const { cart } = (await post("/store/carts")) as { cart: { id: string } };
  for (const variant_id of variants) {
    await post(`/store/carts/${cart.id}/line-items`, { variant_id, quantity: 1 });
  }
  await request.post(`${MOCK}/store/carts/${cart.id}/customer`, {
    headers: { authorization: `Bearer ${token}` },
  });
  await post(`/store/carts/${cart.id}`, {
    shipping_address: {
      first_name: "Karim Ahmed",
      phone: "01700000000",
      address_1: "House 12, Road 4",
      city: "Dhaka",
      province: "Dhaka",
      country_code: "bd",
    },
    metadata: { locale: "en" },
  });
  await post(`/store/carts/${cart.id}/shipping-methods`, { option_id: "so_dhaka" });
  const { payment_collection } = (await post("/store/payment-collections", {
    cart_id: cart.id,
  })) as { payment_collection: { id: string } };
  await post(`/store/payment-collections/${payment_collection.id}/payment-sessions`, {
    provider_id: "pp_system_default",
  });
  const { order: placed } = (await post(`/store/carts/${cart.id}/complete`)) as {
    order: { id: string; display_id: number };
  };
  const at = (days: number) => new Date(Date.now() - days * DAY).toISOString();
  await request.post(`${MOCK}/__mock/orders/${placed.id}`, {
    data: {
      shipments: [
        {
          courier: "pathao",
          tracking_number: "PX1",
          tracking_url: null,
          shipped_at: at((daysAgo ?? 0) + 1),
          delivered_at: daysAgo === null ? null : at(daysAgo),
        },
      ],
    },
  });
  return placed;
}

async function signIn(page: Page, phone: string, next: string, bn = false) {
  await page.goto(`${bn ? "/bn" : ""}/account/login?next=${encodeURIComponent(next)}`);
  await page.getByRole("textbox", { name: bn ? "মোবাইল নম্বর" : "Mobile number" }).fill(phone);
  await page.getByLabel(bn ? "পাসওয়ার্ড" : "Password").fill(PASSWORD);
  await page.getByRole("button", { name: bn ? "লগইন" : "Sign in", exact: true }).click();
  await page.waitForURL((u) => u.pathname === next, { waitUntil: "domcontentloaded" });
}

const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );

test("signed out goes to login and back; a new customer sees the empty state", async ({
  page,
  request,
  isMobile,
}) => {
  await page.goto("/account/warranty");
  await page.waitForURL((u) => u.pathname === "/account/login");
  expect(new URL(page.url()).searchParams.get("next")).toBe("/account/warranty");

  const phone = newPhone();
  await customer(request, phone);
  // The menu entry sits after Quotations (Figma sidebar): the side menu, or the phone list.
  await signIn(page, phone, isMobile ? "/account" : "/account/warranty");
  const menu = page.locator("main").getByRole("navigation", { name: "Account menu" });
  const labels = await menu.getByRole("link").allTextContents();
  const at = labels.findIndex((l) => l.includes("Warranty & Service"));
  expect(at).toBeGreaterThan(0);
  expect(labels[at - 1]).toContain("Quotations");
  if (isMobile) {
    await menu.getByRole("link", { name: /Warranty & Service/ }).click();
    await page.waitForURL((u) => u.pathname === "/account/warranty");
  } else {
    await expect(menu.getByRole("link", { name: /Warranty & Service/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
  }
  const main = page.locator("main");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("Warranty & Service");
  await expect(main.getByText("No products under warranty yet")).toBeVisible();
  await expect(main.getByRole("link", { name: "New Service Request" })).toHaveAttribute(
    "href",
    "/contact?topic=warranty#contact-form-title",
  );
});

test("delivered products with a warranty: covered, ending soon, expired; Claim goes to contact", async ({
  page,
  request,
  isMobile,
}) => {
  const phone = newPhone();
  const token = await customer(request, phone);
  const recent = await order(request, token, ["variant_2", "variant_17"], 30);
  await order(request, token, ["variant_6"], 350);
  await order(request, token, ["variant_5"], 400);
  await order(request, token, ["variant_9"], null);

  await signIn(page, phone, "/account/warranty");
  const main = page.locator("main");
  const rows = main.getByTestId("warranty-row");
  // variant_17 has no warranty and variant_9 is not delivered yet: neither is listed.
  await expect(rows).toHaveCount(3);
  // Still covered first, the soonest to end on top; the expired last.
  await expect(rows.nth(0).getByTestId("warranty-state")).toHaveText(/^Expires in 1[4-7] days$/);
  await expect(rows.nth(1).getByTestId("warranty-state")).toHaveText(
    /^[A-Z][a-z]{2} \d{4} \(1[01] months left\)$/,
  );
  await expect(rows.nth(2).getByTestId("warranty-state")).toHaveText("Expired");
  await expect(rows.nth(1)).toContainText(`Order #${recent.display_id} · delivered `);
  await expect(rows.nth(1)).toContainText("warranty until ");
  await expect(
    rows.nth(1).getByRole("link", { name: `Order #${recent.display_id}`, exact: false }),
  ).toHaveAttribute("href", `/account/orders/${recent.id}`);

  // Claim on the two still covered, none once expired.
  const claims = main.getByRole("link", { name: /^Claim warranty for / });
  await expect(claims).toHaveCount(2);
  await expect(claims.first()).toHaveAttribute(
    "href",
    /^\/contact\?topic=warranty&order=\d+&product=[^#]+#contact-form-title$/,
  );
  await expect(rows.nth(2).getByRole("link", { name: /^Claim/ })).toHaveCount(0);

  expect(await axeViolations(page)).toEqual([]);
  await noOverflow(page);
  if (!isMobile) {
    // Tablet (no F-34 tablet frame): the rows wrap, nothing scrolls sideways.
    await page.setViewportSize({ width: 834, height: 1112 });
    await noOverflow(page);
  }

  // The contact form opens with the topic, the order number and the product filled in.
  const asked = new URL((await claims.first().getAttribute("href"))!, page.url()).searchParams;
  await claims.first().click();
  await page.waitForURL((u) => u.pathname === "/contact");
  await expect(page.getByLabel("Order number")).toHaveValue(asked.get("order")!);
  await expect(page.locator('select[name="topic"]')).toHaveValue("warranty");
  await expect(page.locator('textarea[name="message"]')).toHaveValue(`${asked.get("product")}\n`);
});

test("/bn: Bangla labels with Latin digits", async ({ page, request }) => {
  const phone = newPhone();
  const token = await customer(request, phone);
  await order(request, token, ["variant_2"], 30);
  await order(request, token, ["variant_6"], 350);

  await signIn(page, phone, "/bn/account/warranty", true);
  const main = page.locator("main");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("ওয়ারেন্টি ও সার্ভিস");
  await expect(main.getByRole("heading", { name: "ওয়ারেন্টিতে থাকা আমার পণ্য" })).toBeVisible();
  const states = main.getByTestId("warranty-state");
  await expect(states.nth(0)).toHaveText(/^1[4-7] দিন পর মেয়াদ শেষ$/);
  await expect(states.nth(1)).toHaveText(/\(1[01] মাস বাকি\)$/);
  await expect(main.getByRole("link", { name: /ওয়ারেন্টি ক্লেইম$/ }).first()).toHaveAttribute(
    "href",
    /^\/bn\/contact\?topic=warranty&order=\d+&product=[^#]+#contact-form-title$/,
  );
  await noOverflow(page);
});
