import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, test, type Page } from "@playwright/test";

// Issue 581: Orders → Shipments and Courier performance (B14 176:2543) on the fake API
// (e2e/fake-shipments.mjs).
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const shots = process.env.SHOTS_DIR;
const client = process.env.CLIENT ?? "client";
// packages/ui has axe-core for its own tests.
const axe = readFileSync(
  createRequire(new URL("../../../packages/ui/package.json", import.meta.url)).resolve(
    "axe-core/axe.min.js",
  ),
  "utf8",
);

const MANAGER = [
  "orders.view",
  "orders.edit",
  "orders.fulfil",
  "payments.mark_paid",
  "customers.view",
  "customers.export",
  "audit.view",
];
// Warehouse / Stock: no customer's phone, no export.
const WAREHOUSE = ["orders.view", "orders.fulfil"];
const FIRST = "order_01JG3Z8Q4W5E6R7T8Y9W0V1000";
/** "#1100" (built, so the lint does not read it as a colour). */
const no = (n: number) => `${"#"}${n}`;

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

const scripted = (options: object) =>
  fetch(`${fake}/fake/shipments`, { method: "POST", body: JSON.stringify(options) });
const apiLog = async () => (await (await fetch(`${fake}/log`)).json()) as string[];
async function shot(page: Page, name: string, fullPage = true) {
  if (shots) await page.screenshot({ path: `${shots}/${client}-${name}.png`, fullPage });
}
const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
/** The screen itself; the frame around it (top bar, menu) belongs to the shell. */
async function violations(page: Page) {
  await page.evaluate(axe);
  return page.evaluate(async () => {
    const run = (
      window as unknown as {
        axe: {
          run: (
            context: string,
          ) => Promise<{ violations: { id: string; nodes: { html: string }[] }[] }>;
        };
      }
    ).axe.run;
    return (await run("main")).violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`);
  });
}
const tab = (page: Page, name: RegExp) => page.getByRole("tab", { name });
const rows = (page: Page) => page.locator("tbody tr");
const row = (page: Page, n: number) => rows(page).filter({ hasText: no(n) });

test.beforeEach(async ({ page }) => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
  await page.setViewportSize({ width: 1440, height: 1000 });
});

test("the list: counts, statuses, cash, and the order of a parcel", async ({ page }) => {
  await as(page, MANAGER);
  await page.goto("/orders");
  await page.getByRole("link", { name: "Shipments", exact: true }).click();
  await expect(page).toHaveURL(/\/orders\/shipments$/);
  await expect(page.getByRole("heading", { level: 1, name: "Shipments" })).toBeVisible();
  for (const [name, count] of [
    ["All", 60],
    ["Waiting for a courier", 3],
    ["Booked", 2],
    ["On the way", 3],
    ["On hold", 1],
    ["Failed attempt", 1],
    ["Returned or cancelled", 3],
    ["Delivered", 47],
  ] as const) {
    await expect(tab(page, new RegExp(`^${name} ${count}$`))).toBeVisible();
  }
  await expect(rows(page)).toHaveCount(50);
  await expect(row(page, 1100)).toContainText("No courier yet");
  await expect(row(page, 1100)).toContainText("৳2,500");
  await expect(row(page, 1100)).toContainText("Dhaka · 01700000000");
  await expect(row(page, 1099)).toContainText("Booking not certain");
  await expect(row(page, 1097)).toContainText(`${no(1097)} (1/2)`);
  await expect(row(page, 1097)).toContainText("Sent by hand");
  await expect(row(page, 1095)).toContainText("Carried by Test Rider");
  await expect(row(page, 1095)).toContainText("On the way");
  await expect(row(page, 1094)).toContainText("Courier says: hold");
  await expect(row(page, 1092)).toContainText("Lost");
  await expect(row(page, 1090)).toContainText("Test, no cash");
  // A tracking number is a link only to a web address.
  await expect(row(page, 1097).getByRole("link", { name: /^Track DX50003/ })).toHaveAttribute(
    "href",
    "https://courier.example/DX50003",
  );
  await expect(row(page, 1096)).toContainText("DX50004");
  await expect(row(page, 1096)).toContainText("Check the order");
  await expect(row(page, 1096).getByRole("link", { name: /Track/ })).toHaveCount(0);

  // The couriers' cash and our own team's are never one sum.
  const cash = page.getByRole("region", { name: "Cash on its way" });
  await expect(cash).toContainText("Couriers still have to collect");
  await expect(cash).toContainText("৳10,180");
  await expect(cash).toContainText("1 parcel is not in it: amount not certain");
  await expect(cash).toContainText("1 test booking is not in it");
  await expect(cash).toContainText("৳2,550");
  expect(await fits(page)).toBe(true);
  expect(await violations(page)).toEqual([]);
  await shot(page, "shipments-1440");

  await page.getByRole("link", { name: "Next page" }).click();
  await expect(page.getByText("51–60 of 60")).toBeVisible();
  await page.goBack();
  await page.getByRole("link", { name: `Open order ${no(1100)}` }).click();
  await expect(page).toHaveURL(new RegExp(`order=${FIRST}`));
  await expect(
    page.getByRole("dialog").getByRole("heading", { name: `Order ${no(1100)}` }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/orders\/shipments$/);
});

test("tabs and filters are in the address; the counts follow the filters", async ({ page }) => {
  await as(page, MANAGER);
  await page.goto("/orders/shipments");
  await tab(page, /^On the way 3$/).click();
  await expect(page).toHaveURL(/tab=on_the_way$/);
  await expect(rows(page)).toHaveCount(3);
  await page.getByRole("combobox", { name: "Courier" }).click();
  await page.getByRole("option", { name: "Own delivery" }).click();
  await expect(page).toHaveURL(/courier=Own\+delivery/);
  await expect(tab(page, /^All 2$/)).toBeVisible();
  await expect(rows(page)).toHaveCount(1);
  await tab(page, /^Failed attempt 0$/).click();
  await expect(page.getByText("No parcels match these filters")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).first().click();
  await expect(page).toHaveURL(/\/orders\/shipments\?tab=failed$/);
  await expect(rows(page)).toHaveCount(1);

  // A day: typed key by key, the list is asked once, for the whole day.
  const today = new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);
  const from = page.getByLabel("Packed from");
  await from.fill(today);
  await expect(page).toHaveURL(new RegExp(`from=${today}`));
  await expect(page.getByText(/^Parcels packed since /)).toBeVisible();
  await expect(from).toBeFocused();
  await page.reload();
  await expect(from).toHaveValue(today);
  await page.getByRole("button", { name: "Clear filters" }).first().click();
  await expect(from).toHaveValue("");
});

test("labels: the chosen parcels' orders in one PDF, a double-click opens it once", async ({
  page,
}) => {
  await as(page, MANAGER);
  await page.goto("/orders/shipments");
  const pick = (n: number, more = "") =>
    rows(page).getByRole("checkbox", { name: `Select parcel ${no(n)}${more}` });
  // Delivered and returned parcels need no label.
  await expect(pick(1092)).toBeDisabled();
  await expect(pick(1089)).toBeDisabled();
  await pick(1100).check();
  await pick(1097, " (1/2)").check();
  const bar = page.getByRole("region", { name: "Print labels" });
  await expect(bar).toContainText("2 parcels selected");
  await expect(bar).toContainText("every packed parcel of these orders that is not delivered yet");
  await shot(page, "shipments-labels-1440", false);
  expect(await violations(page)).toEqual([]);

  const link = bar.getByRole("link", { name: /^Labels 100 × 150 mm \(opens/ });
  await expect(link).toHaveAttribute(
    "href",
    `/api/admin/parcel-labels?size=100x150&locale=en&order_ids=${FIRST},order_01JG3Z8Q4W5E6R7T8Y9W0V1003`,
  );
  const answer = page.context().waitForEvent("response", (r) => r.url().includes("parcel-labels"));
  await link.dblclick();
  expect((await answer).headers()["content-type"]).toBe("application/pdf");
  await page.waitForTimeout(500);
  expect((await apiLog()).filter((l) => l.includes("parcel-labels"))).toHaveLength(1);

  // Another tab shows other parcels: nothing hidden stays chosen.
  await tab(page, /^Failed attempt/).click();
  await expect(bar).toHaveCount(0);
  // Select all takes the parcels that can have a label.
  await tab(page, /^All/).click();
  await page.getByRole("checkbox", { name: /^Select all parcels/ }).check();
  await expect(bar).toContainText("10 parcels selected");
  // By keyboard: the button goes with the bar, and the focus is on the list's tabs.
  await bar.getByRole("button", { name: "Clear the selection" }).press("Enter");
  await expect(bar).toHaveCount(0);
  await expect(tab(page, /^All/)).toBeFocused();
});

test("until the next list is there, nothing of the old one can be chosen", async ({ page }) => {
  await as(page, MANAGER);
  await page.goto("/orders/shipments?tab=failed");
  const all = page.getByRole("checkbox", { name: /^Select all parcels/ });
  await expect(all).toBeEnabled();
  await expect(rows(page)).toHaveCount(1);
  // The server is slow with the page of the other tab.
  let go = () => {};
  const wait = new Promise<void>((done) => (go = done));
  await page.route(
    (url) => url.pathname === "/orders/shipments",
    async (route) => {
      await wait;
      await route.continue();
    },
  );
  await tab(page, /^All/).click();
  await expect(all).toBeDisabled();
  await expect(rows(page)).toHaveCount(1);
  go();
  await all.check();
  await expect(page.getByRole("region", { name: "Print labels" })).toContainText(
    "10 parcels selected",
  );
});

test("the labels' tab says in one sentence why there is no PDF", async ({ page }) => {
  await as(page, MANAGER);
  await page.goto("/orders/shipments");
  const text = await page.evaluate(
    async () => await (await fetch("/api/admin/parcel-labels?size=a4&order_ids=order_x")).text(),
  );
  expect(text).toBe("These orders were not found, so there are no labels. Close this tab.");
});

test("courier performance: counts first, and each count opens the same parcels", async ({
  page,
}) => {
  await as(page, MANAGER);
  await page.goto("/orders/shipments");
  await page.getByRole("link", { name: "Courier performance" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Courier performance" })).toBeVisible();
  await expect(page.getByText(/^Parcels packed in the last 30 days, /)).toBeVisible();
  const of = (name: string) => rows(page).filter({ hasText: name });
  await expect(of("Pathao")).toContainText("3 not finished");
  await expect(of("Pathao")).toContainText("23 of 24");
  await expect(of("Pathao")).toContainText("96%");
  await expect(of("Pathao")).toContainText("1 lost");
  await expect(of("Pathao")).toContainText("2 of 27"); // one of them was delivered later
  await expect(of("Steadfast")).toContainText("Newest status only");
  // Too few for a percentage.
  await expect(of("Own delivery")).toContainText("1 of 1");
  await expect(of("Own delivery")).not.toContainText("%");
  await expect(of("Own delivery")).toContainText("Under 1 day");
  await expect(page.getByText("2 test bookings are not counted.")).toBeVisible();
  await expect(
    page.getByText("1 booking cancelled before pickup. It is not counted."),
  ).toBeVisible();
  await expect(page.getByText(/^Not shown yet: how many parcels came on time/)).toBeVisible();
  await expect(page.getByText(/^Finished: delivered, or returned or lost/)).toBeVisible();
  expect(await fits(page)).toBe(true);
  expect(await violations(page)).toEqual([]);
  await shot(page, "performance-1440");

  await page.getByRole("link", { name: /^Delivered: 23 of 24, Pathao/ }).click();
  await expect(page).toHaveURL(/tab=delivered&courier=Pathao&counted=1&from=.+&to=/);
  await expect(tab(page, /^Delivered 23$/)).toHaveAttribute("aria-selected", "true");
  await expect(tab(page, /^All 27$/)).toBeVisible();
  // The filter shows, and without it the test and the parcel that waits are back.
  const counted = page.getByRole("checkbox", {
    name: "Only parcels counted in Courier performance",
  });
  await expect(counted).toBeChecked();
  await expect(page.getByText(/^Not shown now: /)).toBeVisible();
  await shot(page, "shipments-counted-1440", false);
  await counted.click();
  await expect(page).not.toHaveURL(/counted/);
  await expect(tab(page, /^Delivered 24$/)).toBeVisible();
  await expect(tab(page, /^All 29$/)).toBeVisible();
  await expect(counted).toBeFocused();
  await page.goBack();
  await expect(counted).toBeChecked();
  await page.goBack();
  await page.getByRole("link", { name: /^Returned or lost: 1 of 23, Steadfast/ }).click();
  await expect(rows(page)).toHaveCount(1);
  await expect(tab(page, /^All 25$/)).toBeVisible();
});

test("a role sees what it may: no phone, no cash page, 31 days", async ({ page }) => {
  await as(page, WAREHOUSE);
  await scripted({ own_location: true });
  await page.goto("/orders/shipments");
  await expect(row(page, 1100)).toContainText("Mitu Akter");
  await expect(page.getByText("01700000000")).toHaveCount(0);
  await expect(page.getByText(/up to 31 days at a time/)).toBeVisible();
  await expect(page.getByText("packed at your own location")).toBeVisible();
  const old = page.getByRole("link", { name: /^Book and update parcels/ });
  await expect(old).toHaveAttribute("href", /^https:\/\/admin\.[a-z0-9.-]+\/app\/shipments$/);
  await expect(page.getByRole("link", { name: /^Record courier cash/ })).toHaveCount(0);
  // A page past the first 200 parcels is not asked for.
  await page.goto("/orders/shipments?page=5");
  await expect(page.getByText("Your role sees the first 200 parcels of a list")).toBeVisible();

  await as(page, MANAGER);
  await page.goto("/orders/shipments");
  await expect(page.getByRole("link", { name: /^Record courier cash/ })).toHaveAttribute(
    "href",
    /\/app\/cash-on-delivery$/,
  );

  await as(page, ["catalogue.view"]);
  for (const path of ["/orders/shipments", "/orders/shipments/performance"]) {
    await page.goto(path);
    await expect(page.getByText("Your role does not allow this")).toBeVisible();
  }
  expect(await violations(page)).toEqual([]);
});

test("nothing yet, no answer, and too many parcels", async ({ page }) => {
  await as(page, MANAGER);
  await scripted({ empty: true });
  await page.goto("/orders/shipments");
  await expect(page.getByText("No parcels here yet")).toBeVisible();
  await page.goto("/orders/shipments/performance");
  await expect(page.getByText("No parcels sent in the last 30 days")).toBeVisible();

  await scripted({ capped: true });
  await page.goto("/orders/shipments");
  await expect(page.getByText(/Only the newest 1,000 parcels/)).toBeVisible();
  await page.goto("/orders/shipments/performance");
  await expect(page.getByText(/Only the newest 1,000 are counted/)).toBeVisible();

  for (const path of ["/orders/shipments", "/orders/shipments/performance"]) {
    await page.route("**/api/admin/shipments*/**", (r) => r.fulfill({ status: 503, body: "{}" }));
    await page.route("**/api/admin/shipments?*", (r) => r.fulfill({ status: 503, body: "{}" }));
    await page.goto(path);
    await expect(page.getByText("The shop's server does not answer")).toBeVisible();
    await page.unrouteAll();
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(rows(page).first()).toBeVisible();
  }
});

for (const width of [1280, 820, 390]) {
  test(`${width}: no sideways scrolling, and axe is content`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await as(page, MANAGER);
    await page.goto("/orders/shipments");
    await expect(page.getByText(no(1100)).filter({ visible: true }).first()).toBeVisible();
    expect(await fits(page)).toBe(true);
    await shot(page, `shipments-${width}`);
    await page
      .getByRole("checkbox", { name: `Select parcel ${no(1100)}` })
      .filter({ visible: true })
      .check();
    const bar = page.getByRole("region", { name: "Print labels" });
    await expect(bar).toBeVisible();
    // It never covers the last link of the page.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const last = await page
      .locator("main a")
      .filter({ hasNotText: /^Labels/ })
      .last()
      .boundingBox();
    expect(last!.y + last!.height).toBeLessThanOrEqual((await bar.boundingBox())!.y);
    await page.evaluate(() => window.scrollTo(0, 0));
    expect(await fits(page)).toBe(true);
    expect(await violations(page)).toEqual([]);
    await shot(page, `shipments-labels-${width}`, false);
    await page.goto("/orders/shipments/performance");
    const figure = page.getByText("23 of 24").filter({ visible: true });
    await expect(figure).toBeVisible();
    expect((await figure.boundingBox())!.height).toBeGreaterThanOrEqual(24);
    expect(await fits(page)).toBe(true);
    expect(await violations(page)).toEqual([]);
    await shot(page, `performance-${width}`);
  });
}
