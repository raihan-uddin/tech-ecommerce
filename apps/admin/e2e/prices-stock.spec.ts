import { expect, test, type Page } from "@playwright/test";

// Issue 2319: the stock columns of Catalogue → Prices & stock, on the fake API
// (e2e/fake-medusa.mjs, its "Prices & stock" block). Staff may change stock at Agargaon only.
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const base = ["catalogue.view", "catalogue.edit", "prices.view", "prices.edit", "cost.view"];
const manager = {
  role: "manager",
  permissions: [...base, "stock.view", "stock.edit"],
  hidden_menu: [],
};
const looker = { role: "accounts", permissions: [...base, "stock.view"], hidden_menu: [] };
const pricer = { role: "accounts", permissions: base, hidden_menu: [] };

const DOME = "variant_01JG3Z8Q4W5E6R7T8Y9W0VP101";
const AGARGAON = "sloc_01JG3Z8Q4W5E6R7T8Y9W0V1M01";

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

async function fakePost(route: string, body: unknown) {
  await fetch(`${fake}${route}`, { method: "POST", body: JSON.stringify(body) });
}

async function levels(variant: string): Promise<Record<string, { stocked: number }>> {
  return (await fetch(`${fake}/fake/prices/stock?variant=${variant}`)).json();
}

async function writes(): Promise<string[]> {
  const log = (await (await fetch(`${fake}/log`)).json()) as string[];
  return log.filter((l) => l.startsWith("POST /admin/"));
}

async function open(page: Page, as: Record<string, unknown> = manager) {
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
  await page.goto("/catalogue/prices");
}

const stockBox = (page: Page, name: string, place = "Agargaon showroom") =>
  page.getByRole("textbox", { name: `Stock of ${name} at ${place}`, exact: true });
const price = (page: Page, name: string) =>
  page.getByRole("textbox", { name: `Price of ${name}`, exact: true });
const bar = (page: Page) => page.getByRole("region", { name: "Unsaved changes" });
const rowOf = (page: Page, name: string) =>
  page.getByRole("row").filter({ has: page.getByRole("textbox", { name: `Price of ${name}` }) });
const save = (page: Page) => bar(page).getByRole("button", { name: "Save" }).click();

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
  await fakePost("/fake/prices", {});
});

test("stock per location: editable where the API allows it, kits and uncounted read-only", async ({
  page,
}) => {
  await open(page);
  await expect(page.getByRole("heading", { level: 1, name: "Prices & stock" })).toBeVisible();
  for (const place of ["Agargaon showroom", "Uttara showroom", "Service room"]) {
    await expect(page.getByRole("columnheader", { name: `Stock: ${place}` })).toBeVisible();
  }
  await expect(stockBox(page, "Acme Dome 4MP")).toHaveValue("12");
  await expect(rowOf(page, "Acme Dome 4MP")).toContainText("2 reserved");
  // Not this person's location: the number, no box.
  await expect(stockBox(page, "Acme Dome 4MP", "Uttara showroom")).toHaveCount(0);
  // A kit is read-only; a variant that is not counted says so.
  await expect(stockBox(page, "Clearview Recorder 16")).toHaveCount(0);
  await expect(rowOf(page, "Clearview Recorder 16")).toContainText("Kit");
  await expect(rowOf(page, "Clearview Cable")).toContainText("Not counted");
  await shot(page, "prices-stock-1440");
  await page.setViewportSize({ width: 1280, height: 900 });
  await shot(page, "prices-stock-1280");
  await page.setViewportSize({ width: 820, height: 1180 });
  await shot(page, "prices-stock-tablet");
});

test("a price and a stock number saved in one Save, each on its own", async ({ page }) => {
  await open(page);
  await stockBox(page, "Acme Dome 4MP").fill("15");
  await price(page, "Bolt Bullet range · 4 MP").fill("3600");
  await expect(bar(page)).toContainText("2 changes");
  await save(page);
  await expect(page.getByRole("status").filter({ hasText: "2 saved." })).toBeAttached();
  await expect(rowOf(page, "Acme Dome 4MP")).toContainText("Saved");
  await expect(stockBox(page, "Acme Dome 4MP")).toHaveValue("15");
  expect((await levels(DOME))[AGARGAON]!.stocked).toBe(15);
  expect(await writes()).toContain(
    `POST /admin/inventory-items/${DOME.replace("variant_", "iitem_")}/location-levels/${AGARGAON}`,
  );
  await expect(bar(page)).not.toContainText("change");
});

test("changed meanwhile: the new number is shown, the typed one kept, then saved", async ({
  page,
}) => {
  await open(page);
  await stockBox(page, "Acme Dome 4MP").fill("20");
  await fakePost("/fake/prices/stock", { variant: DOME, location: AGARGAON, stocked: 9 });
  await save(page);
  await expect(rowOf(page, "Acme Dome 4MP")).toContainText("it is 9 now");
  await expect(stockBox(page, "Acme Dome 4MP")).toHaveValue("20");
  expect((await levels(DOME))[AGARGAON]!.stocked).toBe(9);
  await save(page);
  await expect(rowOf(page, "Acme Dome 4MP")).toContainText("Saved");
  expect((await levels(DOME))[AGARGAON]!.stocked).toBe(20);
});

test("the stock lock: not saved, the typed number kept for the next Save", async ({ page }) => {
  await open(page);
  await fakePost("/fake/prices/stock-lock", { on: true });
  await stockBox(page, "Acme Dome 4MP").fill("14");
  await save(page);
  await expect(rowOf(page, "Acme Dome 4MP")).toContainText("someone is changing this stock");
  await expect(stockBox(page, "Acme Dome 4MP")).toHaveValue("14");
  await fakePost("/fake/prices/stock-lock", { on: false });
  await save(page);
  await expect(rowOf(page, "Acme Dome 4MP")).toContainText("Saved");
  expect((await levels(DOME))[AGARGAON]!.stocked).toBe(14);
});

test("saved but not read again: the saved number stays, with a warning", async ({ page }) => {
  await open(page);
  await stockBox(page, "Acme Dome 4MP").fill("16");
  await fakePost("/fake/prices/stock-read", { fail: true });
  await save(page);
  await expect(rowOf(page, "Acme Dome 4MP")).toContainText("Saved");
  await expect(stockBox(page, "Acme Dome 4MP")).toHaveValue("16");
  const warning = page.getByRole("alert").filter({ hasText: "could not be read again" });
  await expect(warning).toBeVisible();
  expect((await levels(DOME))[AGARGAON]!.stocked).toBe(16);
  await expect(bar(page)).not.toContainText("change");
  // Counted again by someone else meanwhile: "Try again" shows their number, not the kept one.
  await fakePost("/fake/prices/stock", { variant: DOME, location: AGARGAON, stocked: 7 });
  await fakePost("/fake/prices/stock-read", { fail: false });
  await warning.getByRole("button", { name: "Try again" }).click();
  await expect(warning).toHaveCount(0);
  await expect(stockBox(page, "Acme Dome 4MP")).toHaveValue("7");
  await expect(bar(page)).not.toContainText("change");
});

test("a number the shop does not take needs a fix and is not sent", async ({ page }) => {
  await open(page);
  await stockBox(page, "Acme Dome 4MP").fill("2.5");
  await expect(rowOf(page, "Acme Dome 4MP")).toContainText("whole number");
  await save(page);
  await expect(bar(page)).toContainText("1 row needs a fix");
  expect(await writes()).toEqual([]);
});

test("without stock.edit the numbers are shown only; without stock.view no stock columns", async ({
  page,
}) => {
  await open(page, looker);
  await expect(rowOf(page, "Acme Dome 4MP")).toContainText("12");
  await expect(page.getByRole("textbox", { name: /^Stock of / })).toHaveCount(0);
  await open(page, pricer);
  await expect(page.getByRole("heading", { level: 1, name: "Prices" })).toBeVisible();
  await expect(price(page, "Acme Dome 4MP")).toBeVisible();
  await expect(page.getByRole("columnheader", { name: /^Stock:/ })).toHaveCount(0);
});
