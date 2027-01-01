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
  await expect(place(page, "Service room")).toContainText("Stock here does not count for the shop");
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

const row = (page: Page, name: string) => ({
  box: panel(page).getByLabel(`On hand at ${name}`),
  save: () => place(page, name).getByRole("button", { name: "Save" }).click(),
  saved: place(page, name).getByRole("status").filter({ hasText: "Saved" }),
});
const levels = (a: number, b: number) => ({
  levels: { [agargaon]: { stocked: a, reserved: 0 }, [uttara]: { stocked: b, reserved: 0 } },
});
const both = { own: [agargaon, uttara] };
const stockRead = (answer: { status: number; skip?: number }) =>
  fakePost("/fake/answer", {
    method: "GET",
    path: "/admin/stock-by-location",
    body: {},
    ...answer,
  });

test("the stock changed meanwhile: the typed number stays, the new one is named, saving again works", async ({
  page,
}) => {
  await open(page, warehouse);
  await tile(page).click();
  // Someone packs an order after the panel was opened.
  await fakePost("/fake/stock", levels(5, 4));
  const a = row(page, "Agargaon showroom");
  await a.box.fill("12");
  await a.save();
  await expect(place(page, "Agargaon showroom")).toContainText("The stock changed meanwhile");
  await expect(place(page, "Agargaon showroom")).toContainText("It is now 5.");
  await expect(a.box).toHaveValue("12");
  await shot(page, "stock-changed-meanwhile");
  // Named until the number is settled.
  await a.box.fill("13");
  await expect(place(page, "Agargaon showroom")).toContainText("It is now 5.");
  await a.save();
  await expect(a.saved).toBeVisible();
  await expect(place(page, "Agargaon showroom")).not.toContainText("It is now");
  expect(await posted(levelPath)).toEqual({ stocked_quantity: 13, expected_quantity: 5 });
});

test("two typed rows, a delivery in between: saving one never writes over the other's change", async ({
  page,
}) => {
  await fakePost("/fake/stock", both);
  await open(page, warehouse);
  await tile(page).click();
  const [a, b] = [row(page, "Agargaon showroom"), row(page, "Uttara showroom")];
  await a.box.fill("7"); // it shows 8
  await b.box.fill("3");
  await fakePost("/fake/stock", levels(28, 4)); // 20 more arrive at Agargaon
  await b.save();
  await expect(b.saved).toBeVisible(); // every row was read again
  await expect(a.box).toHaveValue("7");
  await a.save();
  await expect(place(page, "Agargaon showroom")).toContainText("It is now 28.");
  expect(await posted(levelPath)).toEqual({ stocked_quantity: 7, expected_quantity: 8 });
  expect((await log()).filter((l) => l.startsWith("audit"))).toEqual([
    `audit stock.adjust ${uttara} 3`,
  ]);
  await a.box.fill("27");
  await a.save();
  await expect(a.saved).toBeVisible();
  expect(await posted(levelPath)).toEqual({ stocked_quantity: 27, expected_quantity: 28 });
});

test("typing through the new number on hand: the save still carries the number that was seen", async ({
  page,
}) => {
  await fakePost("/fake/stock", both);
  await open(page, warehouse);
  await tile(page).click();
  const [a, b] = [row(page, "Agargaon showroom"), row(page, "Uttara showroom")];
  await a.box.fill("1"); // it shows 8
  await b.box.fill("3");
  await fakePost("/fake/stock", levels(12, 4)); // 4 more arrive at Agargaon
  await b.save();
  await expect(b.saved).toBeVisible(); // every row was read again
  await a.box.press("End");
  await a.box.pressSequentially("20"); // 12, then 120
  await expect(a.box).toHaveValue("120");
  await a.save();
  await expect(place(page, "Agargaon showroom")).toContainText("It is now 12.");
  expect(await posted(levelPath)).toEqual({ stocked_quantity: 120, expected_quantity: 8 });
});

test("the connection comes back while typing: the save still carries the number that was seen", async ({
  page,
}) => {
  await open(page, warehouse);
  await tile(page).click();
  const a = row(page, "Agargaon showroom");
  await a.box.fill("7");
  await page.context().setOffline(true);
  await a.save();
  await expect(place(page, "Agargaon showroom").getByRole("alert")).toContainText(
    "The shop's server does not answer",
  );
  await fakePost("/fake/stock", levels(28, 4));
  await page.context().setOffline(false);
  await expect(a.box).toHaveValue("7");
  await a.save();
  await expect(place(page, "Agargaon showroom")).toContainText("It is now 28.");
  expect(await posted(levelPath)).toEqual({ stocked_quantity: 7, expected_quantity: 8 });
});

test("the stock lock (409, same number) says busy, not changed; an outage says so", async ({
  page,
}) => {
  await open(page, warehouse);
  await tile(page).click();
  await fakePost("/fake/answer", { method: "POST", path: levelPath, status: 409, body: {} });
  const a = row(page, "Agargaon showroom");
  await a.box.fill("9");
  await a.save();
  await expect(place(page, "Agargaon showroom")).toContainText("is changing this stock right now");
  await expect(place(page, "Agargaon showroom")).not.toContainText("The stock changed meanwhile");
  await fakePost("/fake/answer", { method: "POST", path: levelPath, status: 503, body: {} });
  await a.save();
  await expect(place(page, "Agargaon showroom").getByRole("alert")).toContainText(
    "The shop's server does not answer",
  );
  await fakePost("/fake/answer", { method: "POST", path: levelPath, status: 500, body: {} });
  await a.save();
  await expect(place(page, "Agargaon showroom").getByRole("alert")).toContainText("Not saved");
  await expect(a.box).toHaveValue("9");
  await a.save();
  await expect(a.saved).toBeVisible();
});

test("changed meanwhile and the new number can't be read: nothing typed is lost, saving waits", async ({
  page,
}) => {
  await open(page, warehouse);
  await tile(page).click();
  const a = row(page, "Agargaon showroom");
  await a.box.fill("12");
  await fakePost("/fake/stock", levels(5, 4));
  await stockRead({ status: 503 });
  await a.save();
  await expect(panel(page)).toContainText("The numbers below may be old");
  await expect(place(page, "Agargaon showroom")).toContainText("The new number could not be read.");
  await expect(a.box).toHaveValue("12");
  await expect(
    place(page, "Agargaon showroom").getByRole("button", { name: "Save" }),
  ).toBeDisabled();
  // Retry: the numbers stay marked as old until a read succeeds.
  await fakePost("/fake/answer", {
    method: "GET",
    path: "/admin/stock-by-location",
    status: 503,
    body: {},
    delayMs: 500,
  });
  await panel(page).getByRole("button", { name: "Retry" }).click();
  await expect(panel(page)).toContainText("The numbers below may be old");
  await page.keyboard.press("Escape");
  await expect(tile(page)).not.toContainText("10");
  await expect(card(page)).toContainText("not saved yet");
  await expect(card(page).getByRole("button", { name: "Retry" })).toBeEnabled();
  await card(page).getByRole("button", { name: "Retry" }).click();
  await expect(tile(page)).toContainText("9 in 2 locations");
  await tile(page).click();
  await expect(a.box).toHaveValue("12");
  await a.save();
  await expect(place(page, "Agargaon showroom")).toContainText("It is now 5.");
  await a.save();
  await expect(a.saved).toBeVisible();
  expect(await posted(levelPath)).toEqual({ stocked_quantity: 12, expected_quantity: 5 });
});

test("saved, and the read after it fails: the saved number stays, the rest is marked old", async ({
  page,
}) => {
  await fakePost("/fake/stock", both);
  await open(page, warehouse);
  await tile(page).click();
  const [a, b] = [row(page, "Agargaon showroom"), row(page, "Uttara showroom")];
  await b.box.fill("3");
  await a.box.fill("12");
  await stockRead({ status: 503 });
  await a.save();
  await expect(panel(page)).toContainText("The numbers below may be old");
  await expect(a.saved).toBeVisible();
  await expect(a.box).toHaveValue("12");
  await expect(b.box).toHaveValue("3");
  await fakePost("/fake/stock", levels(11, 4));
  await panel(page).getByRole("button", { name: "Retry" }).click();
  await expect(panel(page)).not.toContainText("may be old");
  await expect(a.box).toHaveValue("11");
  await expect(b.box).toHaveValue("3");
});

test("typing and closing the panel during a save: the newer number and the error wait", async ({
  page,
}) => {
  await fakePost("/fake/stock", { slowMs: 600 });
  await open(page, warehouse);
  await tile(page).click();
  const a = row(page, "Agargaon showroom");
  await a.box.fill("12");
  await a.save();
  await a.box.fill("15");
  await page.keyboard.press("Escape");
  await expect(card(page)).toContainText("not saved yet");
  await expect(tile(page)).toContainText("14 in 2 locations");
  await tile(page).click();
  await expect(a.box).toHaveValue("15");
  await expect(a.saved).toHaveCount(0);
  await a.save();
  await expect(a.saved).toBeVisible();
  expect(await posted(levelPath)).toEqual({ stocked_quantity: 15, expected_quantity: 12 });

  // A save that fails with the panel closed.
  await fakePost("/fake/answer", {
    method: "POST",
    path: levelPath,
    status: 503,
    body: {},
    delayMs: 500,
  });
  await a.box.fill("20");
  await a.save();
  await page.keyboard.press("Escape");
  await expect(card(page)).toContainText("not saved yet");
  await page.waitForTimeout(700);
  await tile(page).click();
  await expect(a.box).toHaveValue("20");
  await expect(place(page, "Agargaon showroom").getByRole("alert")).toContainText(
    "The shop's server does not answer",
  );
});

test("leaving the page with a typed number asks first", async ({ page }) => {
  await open(page, warehouse);
  await tile(page).click();
  await row(page, "Agargaon showroom").box.fill("12");
  const asked = page.waitForEvent("dialog");
  void page.reload().catch(() => undefined);
  const dialog = await asked;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.dismiss();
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
  await expect(panel(page).getByRole("status")).toContainText([
    "Counting started at Agargaon showroom with 6.",
  ]);
  await expect(panel(page).getByLabel("On hand at Agargaon showroom")).toHaveValue("6");
});

test("a viewer of a product at no location cannot start counting", async ({ page }) => {
  await fakePost("/fake/stock", { levels: {} });
  await open(page, viewer);
  await tile(page).click();
  await expect(panel(page)).toContainText("Your role cannot add stock at a location.");
  await expect(panel(page).getByRole("button", { name: "Start counting" })).toHaveCount(0);
});

test("someone else counted there first: their number shows, the typed one waits", async ({
  page,
}) => {
  await fakePost("/fake/stock", { levels: {} });
  await open(page, warehouse);
  await tile(page).click();
  await fakePost("/fake/stock", { levels: { [agargaon]: { stocked: 9, reserved: 0 } } });
  await panel(page).getByLabel("Start counting at").selectOption(agargaon);
  await panel(page).getByLabel("Units on the shelf").fill("6");
  await panel(page).getByRole("button", { name: "Start counting" }).click();
  await expect(place(page, "Agargaon showroom")).toContainText("Someone else counted here first");
  await expect(place(page, "Agargaon showroom")).toContainText("It is now 9.");
  const a = row(page, "Agargaon showroom");
  await expect(a.box).toHaveValue("6");
  await a.save();
  await expect(a.saved).toBeVisible();
  expect(await posted(levelPath)).toEqual({ stocked_quantity: 6, expected_quantity: 9 });
});

test("someone else started at another location: the typed first count stays, to save or clear", async ({
  page,
}) => {
  await fakePost("/fake/stock", { levels: {} });
  await open(page, warehouse);
  await tile(page).click();
  const first = async () => {
    await panel(page).getByLabel("Start counting at").selectOption(agargaon);
    await panel(page).getByLabel("Units on the shelf").fill("6");
  };
  const startedAtUttara = { levels: { [uttara]: { stocked: 4, reserved: 0 } } };
  const startPath = `/admin/inventory-items/${item}/location-levels`;
  await first();
  await fakePost("/fake/stock", startedAtUttara);
  // The failed first count reads the stock again.
  await fakePost("/fake/answer", { method: "POST", path: startPath, status: 503, body: {} });
  await panel(page).getByRole("button", { name: "Start counting" }).click();
  await expect(place(page, "Uttara showroom")).toContainText("On hand: 4");
  await expect(panel(page)).toContainText("Someone else started counting this product meanwhile.");
  await expect(panel(page)).not.toContainText("Not counted at any location yet.");
  await expect(panel(page).getByLabel("Units on the shelf")).toHaveValue("6");
  await shot(page, "stock-started-elsewhere");
  await panel(page).getByRole("button", { name: "Start counting" }).click();
  await expect(row(page, "Agargaon showroom").box).toHaveValue("6");
  await expect(panel(page).getByLabel("Units on the shelf")).toHaveCount(0);
  await expect(place(page, "Uttara showroom")).toContainText("On hand: 4");

  // The same once more, and cleared: nothing is left unsaved.
  await fakePost("/fake/stock", { levels: {} });
  await page.reload();
  await tile(page).click();
  await first();
  await fakePost("/fake/stock", startedAtUttara);
  await fakePost("/fake/answer", { method: "POST", path: startPath, status: 503, body: {} });
  await panel(page).getByRole("button", { name: "Start counting" }).click();
  await panel(page).getByRole("button", { name: "Clear" }).click();
  await expect(panel(page).getByLabel("Units on the shelf")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(card(page)).not.toContainText("not saved yet");
});

test("never counted: switch on after confirming, then start counting", async ({ page }) => {
  await fakePost("/fake/stock", { manage_inventory: false, items: "never" });
  await open(page, manager);
  await expect(card(page)).toContainText("Stock is not counted: customers can order any number.");
  await expect(tile(page)).toHaveCount(0);
  await card(page).getByRole("button", { name: "Count stock" }).click();
  const dialog = page.getByRole("dialog", { name: "Count the stock of this product?" });
  await expect(dialog).toContainText("From now on the shop counts the units of this product.");
  await expect(dialog).toContainText("Customers can buy only as many as there are");
  await expect(dialog).toContainText(
    "Pack its open orders first: orders placed while it was not counted cannot be packed afterwards, and their units are not held.",
  );
  await shot(page, "stock-count-on-confirm");
  await dialog.getByRole("button", { name: "Go back" }).click();
  expect((await log()).filter((l) => l.includes("/variants/"))).toEqual([]);

  await card(page).getByRole("button", { name: "Count stock" }).click();
  await dialog.getByRole("button", { name: "Count stock" }).click();
  // A new stock item is at no location: the next step is the first count.
  await expect(tile(page)).toContainText("Not counted at any location yet.");
  await expect(card(page)).not.toContainText("Stock is not counted");
  await expect(card(page).getByRole("status")).toContainText("Stock is counted now.");
  await expect(tile(page)).toBeFocused();
  expect(await posted(`/admin/products/${id}/variants/${variant}`)).toEqual({
    manage_inventory: true,
  });
  await page.keyboard.press("Enter");
  await panel(page).getByLabel("Start counting at").selectOption(agargaon);
  await panel(page).getByLabel("Units on the shelf").fill("6");
  await panel(page).getByRole("button", { name: "Start counting" }).click();
  await expect(row(page, "Agargaon showroom").box).toHaveValue("6");
});

test("offline switching on fails at once, and is not sent by itself later (issue 2437)", async ({
  page,
}) => {
  await fakePost("/fake/stock", { manage_inventory: false, items: "never" });
  await open(page, manager);
  const count = async () => {
    await card(page).getByRole("button", { name: "Count stock" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Count stock" }).click();
  };
  await page.context().setOffline(true);
  await count();
  // The stock is read again after a failure: that fails too, and says so.
  const alert = card(page).getByRole("alert");
  await expect(alert).toContainText("The shop's server does not answer");
  await page.context().setOffline(false);
  await page.waitForTimeout(300);
  expect((await log()).filter((l) => l.includes("/variants/"))).toEqual([]);
  await alert.getByRole("button", { name: "Retry" }).click();
  await count();
  await expect(tile(page)).toContainText("Not counted at any location yet.");
});

test("counted before: switching on brings its numbers back; backorder is said", async ({
  page,
}) => {
  await fakePost("/fake/stock", {
    manage_inventory: false,
    items: "unlinked",
    allow_backorder: true,
  });
  await open(page, manager);
  await card(page).getByRole("button", { name: "Count stock" }).click();
  const dialog = page.getByRole("dialog", { name: "Count the stock of this product?" });
  await expect(dialog).toContainText("customers can still order any number");
  await expect(dialog).toContainText("its last numbers come back");
  await dialog.getByRole("button", { name: "Count stock" }).click();
  await expect(tile(page)).toContainText("10 in 2 locations");
});

test("Load again here keeps what was typed in the other cards, and they do not save over the change", async ({
  page,
}) => {
  await fakePost("/fake/stock", { manage_inventory: false, items: "never" });
  await open(page, {
    ...manager,
    permissions: [...new Set([...manager.permissions, "catalogue.edit", "catalogue.edit_content"])],
  });
  const gtin = page.getByRole("textbox", { name: "GTIN (barcode)" });
  const name = page.getByRole("textbox", { name: "Name in Bangla" });
  await gtin.fill("4006381333931");
  await name.fill("ডোম ক্যামেরা");
  await page.getByRole("button", { name: "Flag for check" }).click();
  const note = page.getByRole("region", { name: "Flag for check" }).getByLabel("Note");
  await note.fill("Is it a pair?");

  await fakePost("/fake/product/touch", {});
  await card(page).getByRole("button", { name: "Count stock" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Count stock" }).click();
  await card(page).getByRole("button", { name: "Load again" }).click();
  await expect(card(page).getByRole("button", { name: "Load again" })).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("(changed)");
  await expect(gtin).toHaveValue("4006381333931");
  await expect(name).toHaveValue("ডোম ক্যামেরা");
  await expect(note).toHaveValue("Is it a pair?");

  const seo = page.getByRole("region", { name: "Advanced SEO" });
  await seo.getByRole("button", { name: "Save" }).click();
  await expect(seo.getByText("Someone else changed this meanwhile")).toBeVisible();
  await expect(gtin).toHaveValue("4006381333931");
  expect((await log()).filter((l) => l.startsWith("POST /admin/"))).toEqual([]);
});

test("switching on is refused: it says what to do, the note stays", async ({ page }) => {
  await fakePost("/fake/stock", { manage_inventory: false, items: "never" });
  await fakePost("/fake/answer", {
    method: "POST",
    path: `/admin/products/${id}/variants/${variant}`,
    status: 400,
    body: {},
  });
  await open(page, manager);
  await card(page).getByRole("button", { name: "Count stock" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Count stock" }).click();
  await expect(card(page)).toContainText("Counting could not be switched on");
  await expect(card(page)).toContainText("Its stock is still not counted.");
  await expect(card(page)).toContainText("Stock is not counted");
});

test("managed inventory off + kit: the note and the reason, no Count stock", async ({ page }) => {
  // Its parts are linked already: switching on would count their stock at once.
  await fakePost("/fake/stock", { manage_inventory: false, kit: true });
  await open(page, manager);
  await expect(card(page)).toContainText("Stock is not counted: customers can order any number.");
  await expect(card(page)).toContainText("A kit or bundle: its stock comes from its parts.");
  await expect(card(page).getByRole("button", { name: "Count stock" })).toHaveCount(0);
});

test("managed inventory off with a stock item still linked: Count stock keeps it", async ({
  page,
}) => {
  await fakePost("/fake/stock", { manage_inventory: false });
  await open(page, manager);
  await expect(card(page)).toContainText("Stock is not counted: customers can order any number.");
  await card(page).getByRole("button", { name: "Count stock" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Count stock" }).click();
  await expect(tile(page)).toContainText("10 in 2 locations");
});

test("switched on, but the answer is lost: the stock is read again and shows it", async ({
  page,
}) => {
  await fakePost("/fake/stock", { manage_inventory: false });
  await open(page, manager);
  // The card has read the stock before it changes below.
  await expect(card(page).getByRole("button", { name: "Count stock" })).toBeVisible();
  // Written by the server, which then answers with an error.
  await fakePost("/fake/stock", { manage_inventory: true });
  await fakePost("/fake/answer", {
    method: "POST",
    path: `/admin/products/${id}/variants/${variant}`,
    status: 500,
    body: {},
  });
  await card(page).getByRole("button", { name: "Count stock" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Count stock" }).click();
  await expect(tile(page)).toContainText("10 in 2 locations");
  await expect(card(page).getByRole("status")).toContainText("Stock is counted now.");
  await expect(card(page)).not.toContainText("could not be switched on");
});

test("managed inventory off without the product-edit right: the note, no switch", async ({
  page,
}) => {
  await fakePost("/fake/stock", { manage_inventory: false, items: "never" });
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

test("a counted product without a stock row: could not load, never not counted or 0", async ({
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

test("renamed elsewhere after the page was opened: its stock is still found", async ({ page }) => {
  await open(page, warehouse);
  await tile(page).click();
  await fakePost("/fake/stock", { title: "Turret camera" });
  const a = row(page, "Agargaon showroom");
  await a.box.fill("12");
  await a.save();
  await expect(a.saved).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tile(page)).toContainText("14 in 2 locations");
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
