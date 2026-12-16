import { expect, test, type APIRequestContext } from "@playwright/test";
import { newCustomer, signIn } from "./helpers.ts";

// Price alerts (issue 905, Figma 198:3422, 198:3458, 198:3669) on the mock Store API. Mock
// product i = 27 (৳24,450) has a price history, so the alert row sits in that card; i = 1
// (৳2,350) has none, so the row has a card of its own. The mock follows the backend: POST
// /store/demand/price-alerts, `price_alerts` in GET /store/demand/alerts, DELETE by id.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const WITH_HISTORY = "/hikvision-ipc2127-2mp";
const NO_HISTORY = "/uniview-ipc2101-3mp";
const CALL_FOR_PRICE = "/hikvision-ipc2107-3mp";
const newPhone = () => `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
const newEmail = () => `rahim${Math.random().toString(36).slice(2, 10)}@example.test`;

const priceAlerts = async (request: APIRequestContext, token: string) =>
  (
    (await (
      await request.get(`${MOCK}/store/demand/alerts`, {
        headers: { authorization: `Bearer ${token}` },
      })
    ).json()) as { price_alerts: { id: string; status: string; target_amount: number }[] }
  ).price_alerts;

test("the buy box links lead to the alert row; a guest sets an alert", async ({ page }) => {
  await page.goto(WITH_HISTORY);
  const link = page.getByRole("link", { name: "Price Drop Alert" });
  await expect(link).toBeVisible();
  await link.click();
  await expect(page).toHaveURL(/#price-alert$/);
  const form = page.getByTestId("price-history").getByRole("form", { name: "Price alert" });
  await expect(form).toBeInViewport();
  await expect(form).toContainText("Notify me when the price drops to");
  const amount = form.getByRole("textbox", { name: "Alert price in taka" });
  // The suggestion is 5% under the price now.
  await expect(amount).toHaveValue("23227");

  // Not below the price now, and no email: both are refused, nothing is sent.
  await amount.fill("24450");
  await form.getByRole("button", { name: "Set alert" }).click();
  await expect(form).toContainText("Enter a whole amount below ৳24,450");
  await expect(form).toContainText("This field is required");

  await amount.fill("23,000");
  await form.getByRole("textbox", { name: "Email" }).fill(newEmail());
  await form.getByRole("button", { name: "Set alert" }).click();
  await expect(page.getByTestId("price-alert")).toContainText(
    "We'll email you once, when the price is ৳23,000 or lower.",
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});

test("/bn, a product without a chart: the row has its own card; a failed send says so", async ({
  page,
}) => {
  await page.goto(`/bn${NO_HISTORY}`);
  await expect(page.getByTestId("price-history")).toHaveCount(0);
  const form = page.getByRole("form", { name: "দামের অ্যালার্ট" });
  await expect(form).toContainText("দাম এত বা তার কম হলে আমাকে জানান");
  await form.getByRole("textbox", { name: "ইমেইল" }).fill("fail@example.test"); // the mock answers 503
  await form.getByRole("button", { name: "অ্যালার্ট দিন" }).click();
  await expect(form.getByRole("alert")).toBeVisible();
  await expect(form.getByRole("textbox", { name: "ইমেইল" })).toBeVisible(); // the form stays
});

test("a call-for-price product has no price alert", async ({ page }) => {
  await page.goto(CALL_FOR_PRICE);
  await expect(page.getByRole("tab", { name: "Specification" })).toBeVisible();
  await expect(page.getByTestId("price-alert")).toHaveCount(0);
  await expect(page.getByTestId("price-alert-link")).toHaveCount(0);
});

test("signed in: the alert shows under /account/alerts and can be cancelled", async ({
  page,
  request,
  isMobile,
}) => {
  const phone = newPhone();
  const token = await newCustomer(request, phone);
  await signIn(page, phone, "/account");
  await page.goto(NO_HISTORY);
  const form = page.getByRole("form", { name: "Price alert" });
  await form.getByRole("textbox", { name: "Alert price in taka" }).fill("2000");
  await form.getByRole("textbox", { name: "Email" }).fill(newEmail());
  await form.getByRole("button", { name: "Set alert" }).click();
  await expect(page.getByTestId("price-alert")).toContainText("৳2,000 or lower");
  expect(await priceAlerts(request, token)).toMatchObject([
    { status: "active", target_amount: 2000 },
  ]);

  await page.goto("/account/alerts");
  const main = page.locator("main");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("Price & Stock Alerts");
  const row = main.getByTestId("alert-row");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Uniview IPC2101-3MP IP Camera");
  await expect(row).toContainText("Notify when the price is ৳2,000 or lower");
  if (!isMobile) await expect(row).toContainText("Price drop");
  await expect(row.getByTestId("alert-status")).toHaveText("Waiting");

  await row.getByRole("button", { name: /^Remove the alert for Uniview/ }).click();
  await row
    .getByTestId("alert-cancel-confirm")
    .getByRole("button", { name: "Yes", exact: true })
    .click();
  await expect(main.getByText("Alert removed.")).toBeVisible();
  await expect(main.getByTestId("alert-row")).toHaveCount(0);
  expect(await priceAlerts(request, token)).toEqual([]);
});

test("an answered price alert says so and cannot be cancelled", async ({ page, request }) => {
  const phone = newPhone();
  const token = await newCustomer(request, phone);
  const res = await request.post(`${MOCK}/store/demand/price-alerts`, {
    headers: { authorization: `Bearer ${token}` },
    data: { variant_id: "variant_1", email: newEmail(), target_amount: 2100, locale: "en" },
  });
  expect(res.status()).toBe(201);
  const [alert] = await priceAlerts(request, token);
  await request.post(`${MOCK}/__mock/demand/${alert!.id}?status=notified`);

  await signIn(page, phone, "/account/alerts");
  const row = page.locator("main").getByTestId("alert-row");
  await expect(row.getByTestId("alert-status")).toContainText("Price dropped");
  await expect(row.getByRole("button")).toHaveCount(0);
});
