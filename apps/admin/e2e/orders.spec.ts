import { expect, test, type Page } from "@playwright/test";

// Issue 2360: Orders (B05 Order Pipeline 149:2125) on the fake API (e2e/fake-medusa.mjs).
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const shots = process.env.SHOTS_DIR;
const client = process.env.CLIENT ?? "client";

// Order 1100: the newest, a new COD order not called yet. Order 1087: shipped with Pathao.
const FIRST = "order_01JG3Z8Q4W5E6R7T8Y9W0V1000";
const SHIPPED = "order_01JG3Z8Q4W5E6R7T8Y9W0V1013";
// Order 1097: packed, paid another way, with a ৳100 coupon. Order 1095: own delivery.
const COUPON = "order_01JG3Z8Q4W5E6R7T8Y9W0V1003";
const OWN = "order_01JG3Z8Q4W5E6R7T8Y9W0V1005";

const MANAGER = [
  "orders.view",
  "orders.edit",
  "orders.fulfil",
  "refunds.create",
  "customers.view",
  "customers.export",
  "audit.view",
];
// Warehouse / Stock: sees and packs orders, no audit, no export.
const WAREHOUSE = ["orders.view", "orders.fulfil"];

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

async function as(page: Page, permissions: string[]) {
  await fetch(`${fake}/fake/me`, {
    method: "POST",
    body: JSON.stringify({ role: "test", permissions, hidden_menu: [] }),
  });
  await page.context().addCookies([
    {
      name: "__Host-tn_admin",
      value: token({ iat: Math.floor(Date.now() / 1000), actor_id: "user_1" }),
      url: app.replace("http:", "https:"),
      httpOnly: true,
      secure: true,
      sameSite: "Strict",
    },
  ]);
}

async function apiLog(): Promise<string[]> {
  return (await (await fetch(`${fake}/log`)).json()) as string[];
}

async function shot(page: Page, name: string, fullPage = true) {
  if (shots) await page.screenshot({ path: `${shots}/${client}-${name}.png`, fullPage });
}

const tab = (page: Page, name: RegExp) => page.getByRole("tab", { name });
const drawer = (page: Page) => page.getByRole("dialog");
/** "#1100" (built, so the lint does not read it as a colour). */
const no = (n: number) => `${"#"}${n}`;

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("1440: stages with counts, rows, filters and the order drawer", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await as(page, MANAGER);
  await page.goto("/orders");
  await expect(page.getByRole("heading", { name: "Orders", level: 1 })).toBeVisible();
  for (const [name, count] of [
    ["All", 65],
    ["New", 16],
    ["Paid", 7],
    ["Packed", 7],
    ["Shipped", 7],
    ["Delivered", 14],
    ["Returns", 7],
    ["Cancelled", 7],
  ] as const) {
    await expect(tab(page, new RegExp(`^${name} ${count}$`))).toBeVisible();
  }
  const table = page.locator("table");
  await expect(table.locator("tbody tr")).toHaveCount(50);
  const first = table.locator("tbody tr").first();
  await expect(first).toContainText(no(1100));
  await expect(first).toContainText("Arif Hossain");
  await expect(first).toContainText("৳3,810");
  await expect(first).toContainText("COD");
  await expect(first).toContainText("Not called yet");
  await expect(first).toContainText("No courier yet");
  await expect(first).toContainText(/1\dm/);
  await expect(table.locator("tbody tr").filter({ hasText: "Stock short" }).first()).toBeVisible();
  // Nobody reads "Paid" where too much came in (issue 2522).
  const over = table.locator("tbody tr").filter({ hasText: no(1094) });
  await expect(over).toContainText("Paid ৳500 too much");
  await expect(over.getByText("Paid", { exact: true })).toHaveCount(0);
  await expect(page.getByText("1–50 of 65")).toBeVisible();
  await shot(page, "orders-1440");

  // A stage: the tab is in the URL and the queue is asked for it.
  await tab(page, /^New 16$/).click();
  await expect(page).toHaveURL(/\/orders\?tab=new$/);
  await expect(table.locator("tbody tr")).toHaveCount(16);
  expect(await apiLog()).toContain("GET /admin/order-queue");

  // A filter: the counts follow it, the list shows only that payment.
  await page.getByRole("combobox", { name: "Payment" }).click();
  await page.getByRole("option", { name: "Pay at showroom" }).click();
  await expect(page).toHaveURL(/payment=showroom/);
  await expect(tab(page, /^All \d+$/)).not.toHaveText("All 65");
  for (const row of await table.locator("tbody tr").all()) {
    await expect(row).toContainText("Showroom");
  }
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page).toHaveURL(/\/orders\?tab=new$/);

  // The drawer: everything about one order, opened by its number.
  await page.getByRole("link", { name: `Open order ${no(1100)}` }).click();
  await expect(page).toHaveURL(new RegExp(`order=${FIRST}`));
  const d = drawer(page);
  await expect(d.getByRole("heading", { name: `Order ${no(1100)}` })).toBeVisible();
  await expect(d).toContainText("4MP Dome Camera");
  await expect(d).toContainText("1 × ৳3,690");
  await expect(d).toContainText("Delivery");
  await expect(d).toContainText("৳3,810");
  await expect(d).toContainText("Arif Hossain");
  await expect(d).toContainText("arif@example.com");
  await expect(d).toContainText("Customer asked for an evening delivery.");
  await expect(d).toContainText("Not packed yet.");
  await expect(d).toContainText("Order note");
  // Each step opens the old admin's order page, and says so.
  for (const name of ["Pack", "Book the courier", "Returns and refunds"]) {
    const link = d.getByRole("link", {
      name: `${name} (opens the old admin) (opens in a new tab)`,
    });
    await expect(link).toHaveAttribute(
      "href",
      new RegExp(`^https://admin\\.[a-z0-9.-]+/app/orders/${FIRST}$`),
    );
    await expect(link).toHaveAttribute("target", "_blank");
  }
  await shot(page, "orders-drawer-1440", false);
  await page.keyboard.press("Escape");
  await expect(d).toHaveCount(0);
  await expect(page).not.toHaveURL(/order=/);

  // Nothing was written.
  expect((await apiLog()).filter((l) => l.startsWith("POST /admin/"))).toEqual([]);
});

test("a shipped order shows its parcel, courier and tracking", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await as(page, MANAGER);
  await page.goto(`/orders?tab=shipped&order=${SHIPPED}`);
  const d = drawer(page);
  // The courier's name as the queue gives it, not the code stored on the parcel.
  await expect(d).toContainText("Parcel 1 · Pathao");
  await expect(d).toContainText("Tracking DX50013");
  await expect(d).toContainText(/Packed .* · Sent /);
});

test("finds an order by number anywhere, and opens it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await as(page, MANAGER);
  await page.goto("/orders");
  await page.getByRole("searchbox", { name: "Find an order" }).fill(no(1097));
  await expect(page.getByRole("heading", { name: "Orders found: 1" })).toBeVisible();
  // The text stays on the page: no number, name or phone in the address or the history.
  expect(page.url()).not.toContain("1097");
  expect(page.url()).not.toContain("q=");
  // While searching, the stage filters are off.
  await expect(page.getByRole("combobox", { name: "Payment" })).toBeDisabled();
  await page.getByRole("link", { name: `Open order ${no(1097)}` }).click();
  await expect(drawer(page).getByRole("heading", { name: `Order ${no(1097)}` })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Back to the list" }).click();
  await expect(page).toHaveURL(/\/orders$/);
  await expect(page.getByRole("searchbox", { name: "Find an order" })).toHaveValue("");

  await page.getByRole("searchbox", { name: "Find an order" }).fill("nobody at all");
  await expect(page.getByText("No order matches.", { exact: false })).toBeVisible();
});

test("opened from a link: stage and payment from the queue, no COD step on a non-COD order", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await as(page, MANAGER);
  // #1097 is packed and not COD; the New tab does not list it, so the drawer asks the queue.
  await page.goto(`/orders?tab=new&order=${COUPON}`);
  const d = drawer(page);
  await expect(d.getByRole("heading", { name: `Order ${no(1097)}` })).toBeVisible();
  await expect(d.getByText("Packed", { exact: true })).toBeVisible();
  await expect(d).toContainText("Other: Another way of paying");
  await expect(d.getByRole("link", { name: /^Pack \(opens/ })).toBeVisible();
  await expect(d.getByRole("heading", { name: "COD confirmation call" })).toHaveCount(0);
  // A staff note can be added to any order.
  await expect(d.getByRole("textbox", { name: "Add a note" })).toBeVisible();
  expect(await apiLog()).toContain("GET /admin/order-queue");
  // Amounts as the invoice: products before the coupon, the coupon once, the total.
  const amounts = d.getByRole("definition");
  await expect(d).toContainText("Coupon SAVE100");
  await expect(amounts.filter({ hasText: "− ৳100" })).toHaveCount(1);
  await expect(d).toContainText("৳4,900");
  await expect(d).toContainText("৳4,920");
});

for (const [name, body] of [
  ["cannot be read", { status: 503, body: { message: "Service unavailable" } }],
  // More than 200 orders that day: the order is not among the rows the drawer reads.
  ["misses the order", { status: 200, body: { orders: [], count: 0, offset: 0, limit: 200 } }],
] as const) {
  test(`opened from a link, when the queue ${name}: it says so, and Retry reads it`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await as(page, MANAGER);
    // The list asks the queue first; the drawer's look at the order's day is the second ask.
    await fetch(`${fake}/fake/answer`, {
      method: "POST",
      body: JSON.stringify({ method: "GET", path: "/admin/order-queue", skip: 1, ...body }),
    });
    await page.goto(`/orders?tab=new&order=${COUPON}`);
    const d = drawer(page);
    await expect(d.getByRole("heading", { name: `Order ${no(1097)}` })).toBeVisible();
    await expect(d.getByRole("alert")).toContainText("could not be loaded");
    await expect(d.getByText("Packed", { exact: true })).toHaveCount(0);
    await expect(d.getByText("Paid", { exact: true })).toHaveCount(0);
    await d.getByRole("button", { name: "Retry" }).click();
    await expect(d.getByText("Packed", { exact: true })).toBeVisible();
    await expect(d.getByText("Paid", { exact: true })).toBeVisible();
    await expect(d.getByRole("alert")).toHaveCount(0);
  });
}

test("own delivery is named, and closing the drawer keeps the page", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await as(page, MANAGER);
  await page.goto(`/orders?page=2`);
  await page.goto(`/orders?page=2&order=${OWN}`);
  await expect(drawer(page)).toContainText("Parcel 1 · Own delivery");
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/orders\?page=2$/);
});

test("an order opened by its direct link: no console error, and the focus is in the drawer", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  await as(page, MANAGER);
  await page.goto(`/orders?order=${FIRST}`);
  const d = drawer(page);
  await expect(d.getByRole("heading", { name: `Order ${no(1100)}` })).toBeVisible();
  await expect(d.getByRole("button", { name: "Close" })).toBeFocused();
  expect(errors).toEqual([]);
});

test("Warehouse past the first 200 orders: a hint, not a refusal", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await as(page, WAREHOUSE);
  await page.goto("/orders?page=5");
  await expect(page.getByText("Your role sees the first 200 orders of a list")).toBeVisible();
  expect(await apiLog()).not.toContain("GET /admin/order-queue");
  await page.getByRole("button", { name: "Back to the first page" }).click();
  await expect(page.locator("table tbody tr")).toHaveCount(50);
});

test("Warehouse: 31 days, its own steps only, no history", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await as(page, WAREHOUSE);
  await page.goto(`/orders?order=${FIRST}`);
  await expect(page.getByText(/^Orders placed \d+ \w+ \d{4} – \d+ \w+ \d{4}/)).toBeVisible();
  const d = drawer(page);
  await expect(d.getByRole("heading", { name: `Order ${no(1100)}` })).toBeVisible();
  await expect(d.getByRole("link", { name: /^Pack \(opens/ })).toBeVisible();
  await expect(d.getByRole("link", { name: /^Print the invoice/ })).toBeVisible();
  // No orders.edit: no call and no note can be written, the notes are still read.
  await expect(d.getByRole("heading", { name: "COD confirmation call" })).toHaveCount(0);
  await expect(d.getByRole("textbox", { name: "Add a note" })).toHaveCount(0);
  await expect(d).toContainText("Notes and calls");
  await expect(d.getByRole("link", { name: /^Returns and refunds/ })).toHaveCount(0);
  await expect(d.getByRole("heading", { name: "History" })).toHaveCount(0);
  expect(await apiLog()).not.toContain("GET /admin/audit");
});

test("records a COD call and a staff note; the list follows (issue 2405)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await as(page, MANAGER);
  await page.goto(`/orders?tab=new&order=${FIRST}`);
  const d = drawer(page);
  await expect(d.getByRole("heading", { name: "COD confirmation call" })).toBeVisible();
  // Save shows only once something was chosen or typed.
  await expect(d.getByRole("button", { name: "Save call" })).toHaveCount(0);
  await d.getByRole("textbox", { name: "Call note (optional)" }).fill("  Wants it after 6 pm  ");
  await expect(d.getByRole("button", { name: "Save call" })).toBeDisabled();
  await d.getByRole("combobox", { name: "Call result" }).selectOption({ label: "Confirmed" });
  await d.getByRole("button", { name: "Save call" }).click();
  await expect(d.getByRole("status").filter({ hasText: "Call saved." })).toBeVisible();
  expect(
    await (await fetch(`${fake}/fake/body?path=/admin/orders/${FIRST}/cod-call`)).json(),
  ).toEqual({ outcome: "confirmed", note: "Wants it after 6 pm" });
  // The form is empty again; the call is in the list of notes, and in the queue's column.
  await expect(d.getByRole("combobox", { name: "Call result" })).toHaveValue("");
  await expect(d).toContainText("COD call: Confirmed");
  await expect(d).toContainText("Wants it after 6 pm");
  await expect(
    page
      .locator("table tbody tr")
      .filter({ hasText: no(1100) })
      .getByText("Confirmed"),
  ).toBeVisible();

  const note = d.getByRole("textbox", { name: "Add a note" });
  await expect(d.getByRole("button", { name: "Add note" })).toHaveCount(0);
  await note.fill("x".repeat(1001));
  await expect(d.getByText("Too long: at most 1,000 characters.")).toBeVisible();
  await expect(d.getByRole("button", { name: "Add note" })).toBeDisabled();
  await note.fill("Packed with a spare adapter.");
  await d.getByRole("button", { name: "Add note" }).click();
  await expect(d.getByRole("status").filter({ hasText: "Note added." })).toBeVisible();
  await expect(note).toHaveValue("");
  await expect(d).toContainText("Packed with a spare adapter.");
  await shot(page, "orders-drawer-notes-1440", false);
  const posts = (await apiLog()).filter((l) => l.startsWith("POST /admin/"));
  expect(posts).toEqual([
    `POST /admin/orders/${FIRST}/cod-call`,
    `POST /admin/orders/${FIRST}/notes`,
  ]);
});

test("a call saved in a drawer opened from the search: the search is read again", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await as(page, MANAGER);
  await page.goto("/orders");
  await page.getByRole("searchbox", { name: "Find an order" }).fill(no(1100));
  // The number also matches phone numbers; the order itself is among the hits.
  await expect(page.getByRole("heading", { name: /^Orders found: \d+$/ })).toBeVisible();
  await page
    .getByRole("region", { name: /^Orders found/ })
    .getByRole("link", { name: `Open order ${no(1100)}` })
    .click();
  const d = drawer(page);
  const searches = async () => (await apiLog()).filter((l) => l === "GET /admin/orders").length;
  const asked = await searches();
  await d.getByRole("combobox", { name: "Call result" }).selectOption({ label: "No answer" });
  await d.getByRole("button", { name: "Save call" }).click();
  await expect(d.getByRole("status").filter({ hasText: "Call saved." })).toBeVisible();
  await expect(d).toContainText("COD call: No answer");
  await expect.poll(searches).toBeGreaterThan(asked);
});

test("a refused note keeps the text and says why", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await as(page, MANAGER);
  await fetch(`${fake}/fake/answer`, {
    method: "POST",
    body: JSON.stringify({
      method: "POST",
      path: `/admin/orders/${FIRST}/notes`,
      status: 403,
      body: { message: "Not allowed" },
    }),
  });
  await page.goto(`/orders?order=${FIRST}`);
  const d = drawer(page);
  const note = d.getByRole("textbox", { name: "Add a note" });
  await note.fill("Call before delivery.");
  await d.getByRole("button", { name: "Add note" }).click();
  await expect(d.getByRole("alert")).toHaveText("Your role does not allow this.");
  await expect(note).toHaveValue("Call before delivery.");
  // Once more: the API takes it this time.
  await d.getByRole("button", { name: "Add note" }).click();
  await expect(d.getByRole("status").filter({ hasText: "Note added." })).toBeVisible();
  await expect(d.getByRole("alert")).toHaveCount(0);
});

test("prints the invoice: a PDF through the pass-through, English or Bangla (issue 2406)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await as(page, WAREHOUSE);
  await page.goto(`/orders?order=${FIRST}`);
  const d = drawer(page);
  const en = d.getByRole("link", { name: "Print the invoice (opens in a new tab)" });
  const bn = d.getByRole("link", { name: "Invoice in বাংলা (opens in a new tab)" });
  await expect(en).toHaveAttribute("href", `/api/admin/orders/${FIRST}/invoice.pdf?locale=en`);
  await expect(bn).toHaveAttribute("href", `/api/admin/orders/${FIRST}/invoice.pdf?locale=bn`);
  await expect(en).toHaveAttribute("target", "_blank");

  // What the new tab gets, asked from the page as the link asks (same origin).
  const open = (href: string) =>
    page.evaluate(async (url) => {
      const res = await fetch(url);
      return {
        status: res.status,
        type: res.headers.get("content-type"),
        disposition: res.headers.get("content-disposition"),
        text: await res.text(),
      };
    }, href);
  const got = await open((await bn.getAttribute("href"))!);
  expect(got.status).toBe(200);
  expect(got.type).toBe("application/pdf");
  expect(got.disposition).toBe('inline; filename="invoice-1100.pdf"');
  expect(got.text).toMatch(/^%PDF-1\.4\n% bn 1100/);
  const seen = (await (
    await fetch(`${fake}/fake/headers?path=/admin/orders/${FIRST}/invoice.pdf`)
  ).json()) as Record<string, string>;
  expect(seen.accept).toBe("application/pdf");
  expect(seen.authorization).toMatch(/^Bearer /);

  // A refusal is one plain sentence, not the API's JSON.
  await fetch(`${fake}/fake/answer`, {
    method: "POST",
    body: JSON.stringify({
      method: "GET",
      path: `/admin/orders/${FIRST}/invoice.pdf`,
      status: 404,
      body: { message: "Order not found" },
    }),
  });
  const gone = await open((await en.getAttribute("href"))!);
  expect(gone.status).toBe(404);
  expect(gone.type).toBe("text/plain; charset=utf-8");
  expect(gone.text).toBe("This order was not found, so there is no invoice. Close this tab.");
  // The tab reloaded (no same-origin mark): still refused, as one sentence, and the API not asked.
  const invoiceAsks = async () =>
    (await apiLog()).filter((l) => l === `GET /admin/orders/${FIRST}/invoice.pdf`).length;
  const before = await invoiceAsks();
  const reload = await page.request.get(`/api/admin/orders/${FIRST}/invoice.pdf?locale=en`);
  expect(reload.status()).toBe(403);
  expect(reload.headers()["content-type"]).toBe("text/plain; charset=utf-8");
  expect(await reload.text()).toBe("Open the invoice again from the order.");
  expect(await invoiceAsks()).toBe(before);
  // Another file path, or a dot elsewhere, is not forwarded at all.
  expect((await open(`/api/admin/orders/${FIRST}/label.pdf`)).status).toBe(403);
});

test("a role without orders.view is told so", async ({ page }) => {
  await as(page, ["catalogue.view"]);
  await page.goto("/orders");
  await expect(page.getByText("Your role does not allow this")).toBeVisible();
  expect(await apiLog()).not.toContain("GET /admin/order-queue");
});

/** How many pixels the page is wider than the screen. */
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const width of [1280, 1024, 768]) {
  test(`${width}: no row of any tab is wider than the screen`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await as(page, MANAGER);
    for (const tab of ["new", "all"]) {
      await page.goto(`/orders?tab=${tab}`);
      // Measured with the rows in: while they load there is nothing wide on the page.
      await expect(page.getByRole("link", { name: /^Open order / }).first()).toBeVisible();
      expect(await overflow(page), tab).toBeLessThanOrEqual(0);
    }
  });
}

for (const width of [768, 390]) {
  test(`${width}: the list fits as cards, the drawer opens`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await as(page, MANAGER);
    await page.goto("/orders?tab=new");
    // Cards, not the table: it has too many columns for a tablet.
    await expect(page.locator("table")).toBeHidden();
    const cards = page.getByRole("list", { name: "Orders" }).locator("> li");
    await expect(cards).toHaveCount(16);
    await expect(cards.first()).toContainText(no(1100));
    await expect(cards.first()).toContainText(/1\dm/);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    if (width < 768) {
      // The filters fold away behind one button.
      await expect(page.getByRole("combobox", { name: "Payment" })).toBeHidden();
      await page.getByRole("button", { name: "Filters" }).click();
      await expect(page.getByRole("combobox", { name: "Payment" })).toBeVisible();
      await page.getByRole("button", { name: "Filters" }).click();
    }
    await shot(page, `orders-${width}`);
    await page
      .getByRole("link", { name: `Open order ${no(1100)}` })
      .first()
      .click();
    await expect(drawer(page).getByRole("heading", { name: `Order ${no(1100)}` })).toBeVisible();
    await shot(page, `orders-drawer-${width}`, false);
  });
}
