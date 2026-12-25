import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { axeViolations, newCustomer } from "./helpers.ts";

// Account extras (issue 925) on the mock Store API (E2E_MOCK=1): the customer's own stock alerts
// (/account/alerts) and quote requests (/account/quotations). The mock follows the backend:
// GET /store/demand/alerts and /store/demand/requests list only the caller's rows, and
// DELETE /store/demand/alerts/:id cancels only the caller's own waiting alert. EN and /bn;
// desktop and mobile (playwright projects).
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
/** Test-only password for mock accounts (the one `newCustomer` sets). */
const PASSWORD = `camera-${"pass"}1`;
const newPhone = () => `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
/** Out of stock in the fixtures (i % 4 === 0). */
const SOLD_OUT = { variant: "variant_0", path: "/dahua-ipc2100-2mp" };

type Row = { id: string; status: string };

const as = (token: string) => ({ authorization: `Bearer ${token}` });

/** One address per test customer: an active alert is unique per product and email. */
const newEmail = () => `karim${Math.random().toString(36).slice(2, 10)}@example.test`;

async function notify(
  request: APIRequestContext,
  token: string | null,
  variant_id: string,
  email = newEmail(),
) {
  const res = await request.post(`${MOCK}/store/demand/alerts`, {
    ...(token ? { headers: as(token) } : {}),
    data: { variant_id, email, locale: "en" },
  });
  expect(res.status()).toBe(201);
}

async function ask(request: APIRequestContext, token: string, data: Record<string, unknown>) {
  const res = await request.post(`${MOCK}/store/demand/requests`, {
    headers: as(token),
    data: { name: "Karim Ahmed", phone: "01700000000", locale: "en", ...data },
  });
  expect(res.status()).toBe(201);
}

const own = async (request: APIRequestContext, token: string, kind: "alerts" | "requests") =>
  (
    (await (
      await request.get(`${MOCK}/store/demand/${kind}`, { headers: as(token) })
    ).json()) as Record<string, Row[]>
  )[kind]!;

/** What staff or the stock event does (mock test hook). */
const setStatus = (request: APIRequestContext, id: string, status: string) =>
  request.post(`${MOCK}/__mock/demand/${id}?status=${status}`);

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

test("stock alerts: signed out goes to login and back; a new customer sees the empty state", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  await newCustomer(request, phone);
  await page.goto("/account/alerts");
  await page.waitForURL((u) => u.pathname === "/account/login");
  expect(new URL(page.url()).searchParams.get("next")).toBe("/account/alerts");
  await page.getByRole("textbox", { name: "Mobile number" }).fill(phone);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((u) => u.pathname === "/account/alerts");

  const main = page.locator("main");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("Price & Stock Alerts");
  await expect(main.getByRole("heading", { name: "No alerts yet" })).toBeVisible();
  await expect(main.getByTestId("alert-row")).toHaveCount(0);
  // Nothing the shop cannot do: no SMS or push switches (price alerts: price-alerts.spec.ts).
  await expect(main).not.toContainText(/SMS|Push/i);
  await expect(main.getByRole("checkbox")).toHaveCount(0);
  expect(await axeViolations(page)).toEqual([]);
});

test("stock alerts: own alerts with their state, the menu badge, and cancelling one", async ({
  page,
  request,
  isMobile,
}) => {
  const phone = newPhone();
  const token = await newCustomer(request, phone);
  const stranger = await newCustomer(request, newPhone());
  await notify(request, token, SOLD_OUT.variant);
  await notify(request, token, "variant_4");
  await notify(request, token, "variant_8");
  await notify(request, stranger, "variant_12");
  const [, second] = await own(request, token, "alerts");
  await setStatus(request, second!.id, "notified");

  // The badge counts the two still waiting: the sidebar on desktop, the dashboard list on phones.
  await signIn(page, phone, isMobile ? "/account" : "/account/alerts");
  const main = page.locator("main");
  const menu = main.getByRole("navigation", { name: "Account menu" });
  await expect(menu.getByRole("link", { name: /Stock Alerts/ })).toContainText("2");
  await expect(menu.getByRole("link", { name: /Stock Alerts/ })).toContainText("2 alerts waiting");
  if (isMobile) await menu.getByRole("link", { name: /Stock Alerts/ }).click();
  await page.waitForURL((u) => u.pathname === "/account/alerts");

  const rows = main.getByTestId("alert-row");
  await expect(rows).toHaveCount(3);
  const states = rows.getByTestId("alert-status");
  await expect(states).toHaveText(["Waiting", /Back in stock/, "Waiting"]);
  // Phones show the short pill (M24); the date of the email shows from tablets up.
  await expect(states.nth(1).getByText(/^Back in stock · emailed \w+ \d{1,2}, \d{4}$/)).toBeVisible(
    {
      visible: !isMobile,
    },
  );
  await expect(rows.last().getByRole("link")).toHaveAttribute("href", SOLD_OUT.path);
  await expect(rows.last()).toContainText(/Added on \w+ \d{1,2}, \d{4}/);
  await expect(rows.last().locator('[data-stock="out_of_stock"]')).toHaveText("Out of stock");
  // Only a waiting alert can be cancelled.
  await expect(rows.nth(1).getByRole("button")).toHaveCount(0);
  const remove = rows.last().getByRole("button", { name: /^Remove the alert for Dahua/ });
  const box = await remove.boundingBox();
  expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44);
  await noOverflow(page);
  expect(await axeViolations(page)).toEqual([]);

  // Keyboard: Enter opens inline confirmation with focus on "No"; Esc dismisses without cancelling.
  await remove.focus();
  await page.keyboard.press("Enter");
  const confirm = rows.last().getByTestId("alert-cancel-confirm");
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText("Cancel this alert?");
  const noBtn = confirm.getByRole("button", { name: "No", exact: true });
  await expect(noBtn).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(confirm).toHaveCount(0);
  await expect(remove).toBeFocused();
  await expect(rows).toHaveCount(3);

  // Confirming "Yes" cancels the alert and moves focus to the polite live-region status.
  await remove.click();
  await confirm.getByRole("button", { name: "Yes", exact: true }).click();
  await expect(rows).toHaveCount(2);
  // The focused row is gone: focus moves to the status line that says so.
  const removed = main.getByRole("status").filter({ hasText: "Alert removed." });
  await expect(removed).toBeVisible();
  await expect(removed).toBeFocused();
  expect((await own(request, token, "alerts")).map((a) => a.status)).toEqual([
    "active",
    "notified",
  ]);
  // The other customer's alert is untouched and never listed here.
  expect(await own(request, stranger, "alerts")).toHaveLength(1);
  if (!isMobile) await expect(menu.getByRole("link", { name: /Stock Alerts/ })).toContainText("1");
});

test("stock alerts: back-in-stock alert shows live StockBadge and Add to Cart CTA", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  const token = await newCustomer(request, phone);
  // variant_2 is in stock in the mock fixtures (simulates a product that came back in stock).
  await notify(request, token, "variant_2");
  const [alert] = await own(request, token, "alerts");
  await setStatus(request, alert!.id, "notified");

  await signIn(page, phone, "/account/alerts");
  const main = page.locator("main");
  const row = main.getByTestId("alert-row");
  await expect(row).toHaveCount(1);
  await expect(row.locator('[data-stock="in_stock"]')).toHaveText("Back in stock");
  await expect(row.getByTestId("alert-status")).toContainText("Back in stock");
  await expect(row).toContainText(/Added on \w+ \d{1,2}, \d{4}/);
  await expect(row.getByRole("button", { name: /^Add to Cart:/ })).toBeVisible();
  await noOverflow(page);
  expect(await axeViolations(page)).toEqual([]);
});

test("stock alerts: Notify me on a product page while signed in shows up in the account", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  await newCustomer(request, phone);
  await signIn(page, phone, "/account");
  await page.goto(SOLD_OUT.path);
  await page.getByRole("button", { name: "Notify me when available" }).first().click();
  const form = page.getByRole("form", { name: "Get an email when it's back" }).first();
  await form.getByRole("textbox", { name: /email/i }).fill(newEmail());
  await form.getByRole("button", { name: "Notify me" }).click();
  await expect(page.getByText("We'll email you when it's back.").first()).toBeVisible();
  await page.goto("/account/alerts");
  const rows = page.locator("main").getByTestId("alert-row");
  await expect(rows).toHaveCount(1);
  await expect(rows.getByRole("link")).toHaveAttribute("href", SOLD_OUT.path);
});

// Issue 1095: a signed-in sign-up gets its own alert even when a guest already waits with that
// email (guest rows are never attached to an account by email).
test("stock alerts: a signed-in sign-up is kept when a guest already waits with that email", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  const token = await newCustomer(request, phone);
  const email = newEmail();
  await notify(request, null, "variant_16", email);
  await notify(request, token, "variant_16", email);
  expect(await own(request, token, "alerts")).toHaveLength(1);
  await signIn(page, phone, "/account/alerts");
  await expect(page.locator("main").getByTestId("alert-row")).toHaveCount(1);
});

test("/bn stock alerts: Bangla labels with Latin digits; signed out goes to login", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  const token = await newCustomer(request, phone);
  await notify(request, token, SOLD_OUT.variant);
  await notify(request, token, "variant_4");
  const [first] = await own(request, token, "alerts");
  await setStatus(request, first!.id, "notified");

  await page.goto("/bn/account/alerts");
  await page.waitForURL((u) => u.pathname === "/bn/account/login");
  expect(new URL(page.url()).searchParams.get("next")).toBe("/bn/account/alerts");
  await signIn(page, phone, "/bn/account/alerts", true);
  const main = page.locator("main");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("দাম ও স্টকের অ্যালার্ট");
  const rows = main.getByTestId("alert-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.first().getByTestId("alert-status")).toContainText("স্টকে ফিরেছে");
  await expect(rows.last().getByTestId("alert-status")).toHaveText("অপেক্ষায়");
  await expect(rows.last().getByRole("link")).toHaveAttribute("href", `/bn${SOLD_OUT.path}`);
  // "Added on <date>" uses Latin digits on /bn, and inline cancel confirmation works in Bangla.
  await expect(rows.last()).toContainText(/যোগ করা হয়েছে.*\d{4}/);
  await expect(rows.last().locator('[data-stock="out_of_stock"]')).toHaveText("স্টকে নেই");
  const removeBn = rows.last().getByRole("button", { name: /অ্যালার্ট সরান/ });
  await removeBn.click();
  const confirmBn = rows.last().getByTestId("alert-cancel-confirm");
  await expect(confirmBn).toContainText("এই অ্যালার্ট বাতিল করবেন?");
  await expect(confirmBn.getByRole("button", { name: "না", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(confirmBn).toHaveCount(0);
  await removeBn.click();
  await confirmBn.getByRole("button", { name: "হ্যাঁ", exact: true }).click();
  await expect(main.getByRole("status").filter({ hasText: "অ্যালার্ট সরানো হয়েছে।" })).toBeVisible();
  await expect(rows).toHaveCount(1);
  await expect(main).not.toContainText(/[০-৯]/);
  await noOverflow(page);
  expect(await axeViolations(page)).toEqual([]);
});

test("quotations: signed out goes to login; own requests with staff's status only", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  const token = await newCustomer(request, phone);
  const stranger = await newCustomer(request, newPhone());
  await ask(request, token, { variant_id: SOLD_OUT.variant, quantity: 25 });
  await ask(request, token, { product_text: "48-port PoE switch", quantity: 2 });
  await ask(request, stranger, { product_text: "Someone else's request", quantity: 9 });
  const [, first] = await own(request, token, "requests");
  await setStatus(request, first!.id, "called");

  await page.goto("/account/quotations");
  await page.waitForURL((u) => u.pathname === "/account/login");
  expect(new URL(page.url()).searchParams.get("next")).toBe("/account/quotations");
  await signIn(page, phone, "/account/quotations");
  const main = page.locator("main");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("Quotations");
  const rows = main.getByTestId("quote-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("48-port PoE switch");
  await expect(rows.first()).toContainText("Requested");
  await expect(rows.last().getByRole("link")).toHaveAttribute("href", SOLD_OUT.path);
  await expect(rows.last()).toContainText("25");
  await expect(rows.last()).toContainText("Called");
  await expect(main).not.toContainText("Someone else's request");
  // Requests have no number, amount, PDF or online acceptance.
  await expect(main).not.toContainText(/৳|PDF|Accept|valid 7 days|VAT/);
  await noOverflow(page);
  expect(await axeViolations(page)).toEqual([]);
});

test("quotations: the empty state, and Request New Quote sends a request that is then listed", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  await newCustomer(request, phone);
  await signIn(page, phone, "/account/quotations");
  const main = page.locator("main");
  await expect(main.getByRole("heading", { name: "No quote requests yet" })).toBeVisible();
  await main.getByRole("button", { name: "Request New Quote" }).click();
  const dialog = page.getByRole("dialog", { name: "Request this product" });
  await dialog.getByRole("textbox", { name: /Product name or model/ }).fill("16-camera office kit");
  await dialog.getByRole("spinbutton", { name: /Quantity/ }).fill("10");
  await dialog.getByRole("textbox", { name: /Your name/ }).fill("Karim Ahmed");
  await dialog.getByRole("textbox", { name: /Mobile number/ }).fill("01700000000");
  await dialog.getByRole("button", { name: "Send request" }).click();
  await expect(dialog.getByText("Request received")).toBeVisible();
  await page.goto("/account/quotations");
  const rows = main.getByTestId("quote-row");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("16-camera office kit");
  await expect(rows).toContainText("10");
  await expect(rows).toContainText("Requested");
});

test("/bn quotations: Bangla labels with Latin digits", async ({ page, request }) => {
  const phone = newPhone();
  const token = await newCustomer(request, phone);
  await ask(request, token, { product_text: "48-port PoE switch", quantity: 12 });
  await signIn(page, phone, "/bn/account/quotations", true);
  const main = page.locator("main");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("কোটেশন");
  const row = main.getByTestId("quote-row");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("অনুরোধ করা হয়েছে");
  await expect(row).toContainText("12");
  await expect(main).not.toContainText(/[০-৯]/);
  await noOverflow(page);
  expect(await axeViolations(page)).toEqual([]);
});

// The account dashboard's alerts panel (issue 789, part 3): the newest five, cancel back to the
// dashboard, "View all" for the alerts page.
test("dashboard: the alerts panel lists the newest five, cancels back to the dashboard", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  const token = await newCustomer(request, phone);
  // Six alerts: five stock alerts and a price alert, newest last.
  for (const variant of ["variant_0", "variant_4", "variant_8", "variant_12", "variant_16"]) {
    await notify(request, token, variant);
  }
  const price = await request.post(`${MOCK}/store/demand/price-alerts`, {
    headers: as(token),
    data: { variant_id: "variant_2", email: newEmail(), target_amount: 1000, locale: "en" },
  });
  expect(price.status()).toBe(201);
  // One of them was answered (the product came back).
  const [, , , , oldest] = await own(request, token, "alerts");
  await setStatus(request, oldest!.id, "notified");

  await signIn(page, phone, "/account");
  const panel = page.getByTestId("alerts-panel");
  await expect(panel.getByRole("heading", { name: "Price & Stock Alerts" })).toBeVisible();
  const rows = panel.getByTestId("alerts-panel-row");
  await expect(rows).toHaveCount(5);
  // Newest first: the price alert, with its type, target and date.
  await expect(rows.first()).toContainText("Price drop");
  await expect(rows.first()).toContainText("৳1,000");
  await expect(rows.first()).toContainText(/Added /);
  await expect(panel.getByRole("link", { name: /^View all →?$/ })).toHaveAttribute(
    "href",
    "/account/alerts",
  );

  // Cancel a waiting one from the panel: back on the dashboard, which says so.
  const first = rows.first();
  await first.getByRole("button", { name: /^Remove the alert for / }).click();
  await first.getByTestId("alert-cancel-confirm").getByRole("button", { name: "Yes" }).click();
  await page.waitForURL((u) => u.pathname === "/account" && u.searchParams.has("removed"));
  await expect(page.locator("main").getByRole("status")).toHaveText("Alert removed.");
  await expect(rows).toHaveCount(5);
  await expect(rows.first()).not.toContainText("Price drop");

  expect(await axeViolations(page)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});

test("/bn dashboard: the alerts panel in Bangla with Latin digits", async ({ page, request }) => {
  const phone = newPhone();
  const token = await newCustomer(request, phone);
  await notify(request, token, "variant_0");
  await signIn(page, phone, "/bn/account", true);
  const panel = page.getByTestId("alerts-panel");
  await expect(panel.getByRole("heading", { name: "দাম ও স্টকের অ্যালার্ট" })).toBeVisible();
  await expect(panel.getByTestId("alerts-panel-row")).toHaveCount(1);
  await expect(panel.getByRole("link", { name: /^সব দেখুন →?$/ })).toHaveAttribute(
    "href",
    "/bn/account/alerts",
  );
  expect(await panel.innerText()).not.toMatch(/[০-৯]/);
});
