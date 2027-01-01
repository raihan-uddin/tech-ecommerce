import { expect, test, type Page } from "@playwright/test";

// Issue 2317: stock counts on the product screen, on the fake API (e2e/fake-medusa.mjs).
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const id = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2P";
const item = "iitem_01JG3Z8Q4W5E6R7T8Y9W0V1K01";
const agargaon = "sloc_01JG3Z8Q4W5E6R7T8Y9W0V1M01";
const uttara = "sloc_01JG3Z8Q4W5E6R7T8Y9W0V1M02";
const variant = "variant_01JG3Z8Q4W5E6R7T8Y9W0V1V01";
const levelPath = `/admin/inventory-items/${item}/location-levels/${agargaon}`;

const viewer = { role: "sales", permissions: ["catalogue.view", "stock.view"], hidden_menu: [] };
const warehouse = {
  role: "warehouse",
  permissions: ["catalogue.view", "stock.view", "stock.edit"],
  hidden_menu: [],
};
const manager = {
  role: "manager",
  permissions: ["catalogue.view", "catalogue.edit", "stock.view", "stock.edit"],
  hidden_menu: [],
};
const writer = { role: "writer", permissions: ["catalogue.view"], hidden_menu: [] };

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

async function fakePost(route: string, body: unknown) {
  await fetch(`${fake}${route}`, { method: "POST", body: JSON.stringify(body) });
}

async function posted(path: string): Promise<unknown> {
  return (await fetch(`${fake}/fake/body?path=${path}`)).json();
}

async function log(): Promise<string[]> {
  return (await (await fetch(`${fake}/log`)).json()) as string[];
}

async function open(page: Page, as: Record<string, unknown>) {
  await fakePost("/fake/me", as);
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
  await page.goto(`/catalogue/products/${id}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

const card = (page: Page) => page.getByRole("region", { name: "Stock", exact: true });
const panel = (page: Page) => page.getByRole("dialog", { name: "Stock per location" });
const tile = (page: Page) => card(page).getByRole("button", { name: /Stock per location/ });
const place = (page: Page, name: string) =>
  panel(page).getByRole("listitem").filter({ hasText: name });

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("the tile shows what can be sold; the panel one row per location, plain numbers without stock.edit", async ({
  page,
}) => {
  await open(page, viewer);
  // Agargaon 8 − 2 reserved, Uttara 4; the service room is not sold in the shop.
  await expect(tile(page)).toContainText("10 in 2 locations");
  await expect(tile(page)).toContainText("In stock");
  await tile(page).click();
  await expect(panel(page)).toBeVisible();
  await expect(place(page, "Agargaon showroom")).toContainText("On hand: 8");
  await expect(place(page, "Agargaon showroom")).toContainText(
    "Reserved: 2, for orders not packed yet",
  );
  await expect(place(page, "Uttara showroom")).toContainText("On hand: 4");
  await expect(place(page, "Service room")).toContainText("Not sold in the shop");
  await expect(panel(page).getByRole("textbox")).toHaveCount(0);
  await expect(panel(page).getByRole("button", { name: "Save" })).toHaveCount(0);
});

test("stock.edit at one location: a new number is saved, the total updates, others stay plain", async ({
  page,
}) => {
  await open(page, warehouse);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await shot(page, "stock-1440");
  // Keyboard: the tile opens the panel.
  await tile(page).focus();
  await page.keyboard.press("Enter");
  await expect(panel(page)).toBeVisible();
  await shot(page, "stock-panel-1440");
  await expect(panel(page).getByRole("textbox")).toHaveCount(1);
  await expect(place(page, "Uttara showroom")).toContainText("On hand: 4");
  const box = panel(page).getByLabel("On hand at Agargaon showroom");
  await expect(box).toHaveValue("8");

  await box.fill("2.5");
  await place(page, "Agargaon showroom").getByRole("button", { name: "Save" }).click();
  await expect(place(page, "Agargaon showroom")).toContainText(
    "Enter a whole number from 0 to 1,000,000.",
  );
  expect((await log()).filter((l) => l.startsWith("POST /admin/inventory"))).toEqual([]);

  await box.fill("12");
  await box.press("Enter");
  await expect(
    place(page, "Agargaon showroom").getByRole("status").filter({ hasText: "Saved" }),
  ).toBeVisible();
  expect(await posted(levelPath)).toEqual({ stocked_quantity: 12, expected_quantity: 8 });
  expect(await log()).toContain(`audit stock.adjust ${agargaon} 12`);
  await expect(box).toHaveValue("12");
  await page.keyboard.press("Escape");
  await expect(tile(page)).toContainText("14 in 2 locations");
});

test("the stock changed meanwhile: the typed number stays, the new one shows, saving again works", async ({
  page,
}) => {
  await open(page, warehouse);
  await tile(page).click();
  // Someone packs an order after the panel was opened.
  await fakePost("/fake/stock", {
    levels: {
      [agargaon]: { stocked: 5, reserved: 0 },
      [uttara]: { stocked: 4, reserved: 0 },
    },
  });
  const box = panel(page).getByLabel("On hand at Agargaon showroom");
  await box.fill("12");
  await place(page, "Agargaon showroom").getByRole("button", { name: "Save" }).click();
  await expect(place(page, "Agargaon showroom")).toContainText("The stock changed meanwhile");
  await expect(box).toHaveValue("12");
  await expect(place(page, "Agargaon showroom")).toContainText("Reserved: 0");
  await shot(page, "stock-changed-meanwhile");
  await place(page, "Agargaon showroom").getByRole("button", { name: "Save" }).click();
  await expect(
    place(page, "Agargaon showroom").getByRole("status").filter({ hasText: "Saved" }),
  ).toBeVisible();
  expect(await posted(levelPath)).toEqual({ stocked_quantity: 12, expected_quantity: 5 });
});

test("the stock lock (409 try again) is the same state, and an outage says so", async ({
  page,
}) => {
  await open(page, warehouse);
  await tile(page).click();
  await fakePost("/fake/answer", { method: "POST", path: levelPath, status: 409, body: {} });
  const box = panel(page).getByLabel("On hand at Agargaon showroom");
  await box.fill("9");
  await place(page, "Agargaon showroom").getByRole("button", { name: "Save" }).click();
  await expect(place(page, "Agargaon showroom")).toContainText("The stock changed meanwhile");
  await fakePost("/fake/answer", { method: "POST", path: levelPath, status: 503, body: {} });
  await place(page, "Agargaon showroom").getByRole("button", { name: "Save" }).click();
  await expect(place(page, "Agargaon showroom").getByRole("alert")).toContainText(
    "The shop's server does not answer",
  );
  await expect(box).toHaveValue("9");
});

test("not at any location yet: start counting at an own location, then the number", async ({
  page,
}) => {
  await fakePost("/fake/stock", { levels: {} });
  await open(page, warehouse);
  await expect(tile(page)).toContainText("Not counted at any location yet.");
  await tile(page).click();
  const form = panel(page);
  await expect(form).toContainText("Not counted at any location yet.");
  const select = form.getByLabel("Start counting at");
  // Only where this staff member may change stock.
  await expect(select.locator("option")).toHaveText(["Choose a location", "Agargaon showroom"]);
  await form.getByRole("button", { name: "Start counting" }).click();
  await expect(form.getByText("Choose a location").last()).toBeVisible();
  await select.selectOption(agargaon);
  await form.getByLabel("Units on the shelf").fill("6");
  await shot(page, "stock-start-counting");
  await form.getByRole("button", { name: "Start counting" }).click();
  await expect(place(page, "Agargaon showroom")).toBeVisible();
  expect(await posted(`/admin/inventory-items/${item}/location-levels`)).toEqual({
    location_id: agargaon,
    stocked_quantity: 6,
  });
  await expect(panel(page).getByLabel("On hand at Agargaon showroom")).toHaveValue("6");
});

test("a viewer of a product at no location cannot start counting", async ({ page }) => {
  await fakePost("/fake/stock", { levels: {} });
  await open(page, viewer);
  await tile(page).click();
  await expect(panel(page)).toContainText("Your role cannot add stock at a location.");
  await expect(panel(page).getByRole("button", { name: "Start counting" })).toHaveCount(0);
});

test("managed inventory off: a red note; the product-edit role switches counting on after confirming", async ({
  page,
}) => {
  await fakePost("/fake/stock", { manage_inventory: false, items: false });
  await open(page, manager);
  await expect(card(page)).toContainText("Stock is not counted: customers can order any number.");
  await expect(tile(page)).toHaveCount(0);
  await card(page).getByRole("button", { name: "Count stock" }).click();
  const dialog = page.getByRole("dialog", { name: "Count the stock of this product?" });
  await expect(dialog).toContainText("From now on the shop counts the units of this product.");
  await shot(page, "stock-count-on-confirm");
  await dialog.getByRole("button", { name: "Go back" }).click();
  expect((await log()).filter((l) => l.includes("/variants/"))).toEqual([]);

  await card(page).getByRole("button", { name: "Count stock" }).click();
  await dialog.getByRole("button", { name: "Count stock" }).click();
  // A new stock item is at no location: the next step is the first count.
  await expect(tile(page)).toContainText("Not counted at any location yet.");
  await expect(card(page)).not.toContainText("Stock is not counted");
  expect(await posted(`/admin/products/${id}/variants/${variant}`)).toEqual({
    manage_inventory: true,
  });
  await tile(page).click();
  await expect(panel(page).getByLabel("Start counting at")).toBeVisible();
});

test("managed inventory off + kit: the note and the reason, no Count stock", async ({ page }) => {
  // Its parts are linked already: switching on would count their stock at once.
  await fakePost("/fake/stock", { manage_inventory: false, kit: true });
  await open(page, manager);
  await expect(card(page)).toContainText("Stock is not counted: customers can order any number.");
  await expect(card(page)).toContainText("A kit or bundle: its stock comes from its parts.");
  await expect(card(page).getByRole("button", { name: "Count stock" })).toHaveCount(0);
});

test("managed inventory off with a stock item linked: no Count stock either", async ({ page }) => {
  await fakePost("/fake/stock", { manage_inventory: false });
  await open(page, manager);
  await expect(card(page)).toContainText("Stock is not counted: customers can order any number.");
  await expect(card(page).getByRole("button", { name: "Count stock" })).toHaveCount(0);
});

test("managed inventory off without the product-edit right: the note, no switch", async ({
  page,
}) => {
  await fakePost("/fake/stock", { manage_inventory: false, items: false });
  await open(page, warehouse);
  await expect(card(page)).toContainText("Stock is not counted: customers can order any number.");
  await expect(card(page).getByRole("button", { name: "Count stock" })).toHaveCount(0);
});

test("a kit or bundle is read-only with the reason", async ({ page }) => {
  await fakePost("/fake/stock", { kit: true });
  await open(page, warehouse);
  await tile(page).click();
  await expect(panel(page)).toContainText("A kit or bundle: its stock comes from its parts.");
  await expect(panel(page).getByRole("textbox")).toHaveCount(0);
  await expect(place(page, "Agargaon showroom")).toContainText("On hand: 4");
});

test("without stock.view: no stock card, and no stock is asked for", async ({ page }) => {
  await open(page, writer);
  await expect(page.getByRole("region", { name: "Basics" })).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  expect((await log()).filter((l) => l.includes("stock-by-location"))).toEqual([]);
});

test("a read that fails says so and retries", async ({ page }) => {
  await fakePost("/fake/answer", {
    method: "GET",
    path: "/admin/stock-by-location",
    status: 503,
    body: {},
  });
  await open(page, viewer);
  await expect(card(page).getByRole("alert")).toContainText("The shop's server does not answer");
  await card(page).getByRole("button", { name: "Retry" }).click();
  await expect(tile(page)).toContainText("10 in 2 locations");
});

test("rows the name search does not find: could not load, never not counted or 0", async ({
  page,
}) => {
  await fakePost("/fake/stock", { missed: true });
  await open(page, warehouse);
  await expect(card(page).getByRole("alert")).toContainText(
    "The stock of this product could not be loaded",
  );
  await expect(card(page)).not.toContainText("Not counted");
  await expect(tile(page)).toHaveCount(0);
  await fakePost("/fake/stock", { missed: false });
  await card(page).getByRole("button", { name: "Retry" }).click();
  await expect(tile(page)).toContainText("10 in 2 locations");
});

test("1280 px and tablet", async ({ page }) => {
  await open(page, warehouse);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(tile(page)).toBeVisible();
  await shot(page, "stock-1280");
  await page.setViewportSize({ width: 768, height: 1024 });
  await expect(tile(page)).toBeVisible();
  await shot(page, "stock-tablet-768");
  await tile(page).click();
  await shot(page, "stock-panel-tablet-768");
});
