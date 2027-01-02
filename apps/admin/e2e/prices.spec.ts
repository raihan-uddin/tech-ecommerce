import { expect, test, type Page } from "@playwright/test";

// Issue 2319: Catalogue → Prices, on the fake API (e2e/fake-medusa.mjs, its "Prices" block).
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const manager = {
  role: "manager",
  permissions: ["catalogue.view", "catalogue.edit", "prices.view", "prices.edit", "cost.view"],
  hidden_menu: [],
};
const owner = { ...manager, role: "owner" };
const pricer = {
  role: "accounts",
  permissions: ["catalogue.view", "catalogue.edit", "prices.view", "prices.edit"],
  hidden_menu: [],
};
const viewer = { role: "support", permissions: ["catalogue.view", "prices.view"], hidden_menu: [] };
const writer = { role: "writer", permissions: ["catalogue.view"], hidden_menu: [] };

const DOME = "variant_01JG3Z8Q4W5E6R7T8Y9W0VP101";
const BUL2 = "variant_01JG3Z8Q4W5E6R7T8Y9W0VP201";
const BUL4 = "variant_01JG3Z8Q4W5E6R7T8Y9W0VP202";
const NVR = "variant_01JG3Z8Q4W5E6R7T8Y9W0VP301";

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

async function fakePost(route: string, body: unknown) {
  await fetch(`${fake}${route}`, { method: "POST", body: JSON.stringify(body) });
}

async function variant(id: string): Promise<Record<string, unknown>> {
  return (await fetch(`${fake}/fake/prices/variant?id=${id}`)).json();
}

async function posted(path: string): Promise<unknown> {
  return (await fetch(`${fake}/fake/body?path=${path}`)).json();
}

async function writes(): Promise<string[]> {
  const log = (await (await fetch(`${fake}/log`)).json()) as string[];
  return log.filter((l) => l.startsWith("POST /admin/"));
}

async function open(page: Page, as: Record<string, unknown> = manager, query = "") {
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
  await page.goto(`/catalogue/prices${query}`);
}

const price = (page: Page, name: string) =>
  page.getByRole("textbox", { name: `Price of ${name}`, exact: true });
const cfp = (page: Page, name: string) =>
  page.getByRole("switch", { name: `Call for price for ${name}` });
const bar = (page: Page) => page.getByRole("region", { name: "Unsaved changes" });
const row = (page: Page, name: string) =>
  page.getByRole("row").filter({ has: page.getByRole("textbox", { name: `Price of ${name}` }) });

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
  await fakePost("/fake/prices", {});
});

test("Catalogue → Prices: one row per variant with what customers pay, 50 products a page", async ({
  page,
}) => {
  await open(page, manager, "");
  await page.goto("/");
  await page
    .getByRole("navigation", { name: "Admin" })
    .getByRole("link", { name: "Prices" })
    .click();
  await expect(page).toHaveURL(/\/catalogue\/prices$/);
  await expect(page.getByRole("heading", { level: 1, name: "Prices" })).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Admin" }).getByRole("link", { name: "Prices" }),
  ).toHaveAttribute("aria-current", "page");

  // The region price ("Price Bangladesh") is what customers pay.
  await expect(price(page, "Acme Dome 4MP")).toHaveValue("4500");
  await expect(price(page, "Bolt Bullet range · 2 MP")).toHaveValue("3000");
  await expect(price(page, "Bolt Bullet range · 4 MP")).toHaveValue("3500");
  await expect(cfp(page, "Clearview Recorder 16")).toBeChecked();
  await expect(price(page, "Clearview Recorder 16")).toBeDisabled();
  await expect(price(page, "Clearview Cable")).toHaveValue("");
  await expect(page.getByText("Products 1–50 of 56")).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
  // The variants come with the overview (variants=true, issue 2353): no request per product list.
  const log = (await (await fetch(`${fake}/log`)).json()) as string[];
  expect(log.filter((l) => l === "GET /admin/products")).toEqual([]);
  await shot(page, "prices-1440");
  await page.setViewportSize({ width: 1280, height: 900 });
  await shot(page, "prices-1280");
  await page.setViewportSize({ width: 820, height: 1180 });
  await shot(page, "prices-tablet");
});

test("on a phone only the table scrolls sideways, not the page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await expect(page.getByRole("table").getByRole("textbox").first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("several rows saved at once, each on its own through the shop-price rule", async ({
  page,
}) => {
  await open(page);
  await price(page, "Acme Dome 4MP").fill("5200");
  await price(page, "Bolt Bullet range · 2 MP").fill("3100");
  await price(page, "Bolt Bullet range · 4 MP").fill("3600");
  await expect(bar(page)).toContainText("3 changes");
  await expect(row(page, "Acme Dome 4MP")).toContainText("Price Bangladesh");
  await shot(page, "prices-changed");

  await bar(page).getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").filter({ hasText: "3 saved." })).toBeAttached();
  await expect(row(page, "Acme Dome 4MP")).toContainText("Saved");
  await expect(price(page, "Acme Dome 4MP")).toHaveValue("5200");
  expect((await writes()).sort()).toEqual(
    [
      `POST /admin/variants/${DOME}/shop-price`,
      `POST /admin/variants/${BUL2}/shop-price`,
      `POST /admin/variants/${BUL4}/shop-price`,
    ].sort(),
  );
  // The region price is gone, so customers pay what was typed; other prices kept.
  expect(await variant(DOME)).toMatchObject({ shop: 5200, region: null });
  expect(await variant(BUL4)).toMatchObject({ shop: 3600 });
  await expect(bar(page)).not.toContainText("change");
  await shot(page, "prices-saved");
});

test("a failed row keeps its typed price; the others are saved", async ({ page }) => {
  await open(page);
  await fakePost("/fake/answer", {
    method: "POST",
    path: `/admin/variants/${BUL2}/shop-price`,
    status: 503,
    body: { message: "down" },
  });
  await price(page, "Bolt Bullet range · 2 MP").fill("3100");
  await price(page, "Bolt Bullet range · 4 MP").fill("3600");
  await bar(page).getByRole("button", { name: "Save" }).click();
  await expect(row(page, "Bolt Bullet range · 2 MP")).toContainText(
    "Not saved: the shop's server did not answer",
  );
  await expect(price(page, "Bolt Bullet range · 2 MP")).toHaveValue("3100");
  await expect(row(page, "Bolt Bullet range · 4 MP")).toContainText("Saved");
  await expect(bar(page)).toContainText("1 change");
  expect(await variant(BUL4)).toMatchObject({ shop: 3600 });
  expect(await variant(BUL2)).toMatchObject({ shop: 3000 });
  await shot(page, "prices-failed-row");

  // Saving again sends only that row.
  await bar(page).getByRole("button", { name: "Save" }).click();
  await expect(row(page, "Bolt Bullet range · 2 MP")).toContainText("Saved");
  expect(await variant(BUL2)).toMatchObject({ shop: 3100 });
});

test("below cost plus the minimum margin: the other rows are saved, these only by the Owner", async ({
  page,
}) => {
  await open(page);
  const fill = async () => {
    await price(page, "Acme Dome 4MP").fill("4100");
    await price(page, "Patch cord 01").fill("110");
    await price(page, "Bolt Bullet range · 2 MP").fill("3100");
  };
  await fill();
  // Cost 4000 and a 20 % minimum margin: ৳5,000 keeps it.
  await expect(row(page, "Acme Dome 4MP")).toContainText(
    "Below cost plus the minimum margin. Lowest that keeps it: ৳5,000.",
  );
  await expect(row(page, "Bolt Bullet range · 2 MP")).not.toContainText("Below cost");
  await bar(page).getByRole("button", { name: "Save" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "1 saved, 2 not saved." }),
  ).toBeAttached();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(row(page, "Acme Dome 4MP")).toContainText("Only the Owner can set this price");
  await expect(price(page, "Acme Dome 4MP")).toHaveValue("4100");
  expect(await variant(DOME)).toMatchObject({ shop: 5000, region: 4500 });
  expect(await variant(BUL2)).toMatchObject({ shop: 3100 });
  await shot(page, "prices-margin-refused");

  page.on("dialog", (d) => void d.accept());
  await open(page, owner);
  await price(page, "Acme Dome 4MP").fill("4100");
  await price(page, "Patch cord 01").fill("110");
  await bar(page).getByRole("button", { name: "Save" }).click();
  const dialog = page.getByRole("dialog", { name: "with a reason?" });
  await expect(dialog).toContainText("Acme Dome 4MP: ৳4,100 (lowest that keeps it: ৳5,000)");
  await expect(dialog).toContainText("Patch cord 01: ৳110 (lowest that keeps it: ৳125)");
  await dialog.getByRole("button", { name: "Go back" }).click();
  await expect(row(page, "Acme Dome 4MP")).toContainText("Save again to give a reason.");
  await expect(row(page, "Acme Dome 4MP")).not.toContainText("Only the Owner");
  await bar(page).getByRole("button", { name: "Save" }).click();
  await dialog.getByLabel(/^Reason/).press("Enter");
  await expect(dialog).toContainText("Write a reason of 3 letters or more.");
  await dialog.getByLabel(/^Reason/).fill("Clearing old stock");
  await shot(page, "prices-margin-reason");
  // One row's save fails: the reason is still there for the next try (issue 2437).
  const path = `/admin/variants/${DOME}/shop-price`;
  await fakePost("/fake/answer", { method: "POST", path, status: 503, body: {} });
  await dialog.getByLabel(/^Reason/).press("Enter");
  await expect(
    page.getByRole("status").filter({ hasText: "1 saved, 1 not saved." }),
  ).toBeAttached();
  await bar(page).getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByLabel(/^Reason/)).toHaveValue("Clearing old stock");
  await dialog.getByLabel(/^Reason/).press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "1 saved." })).toBeAttached();
  expect(await variant(DOME)).toMatchObject({ shop: 4100, region: null });
  expect(await posted(`/admin/variants/${DOME}/shop-price`)).toMatchObject({
    amount: 4100,
    below_margin_reason: "Clearing old stock",
  });
});

test("a role without the cost can only raise the price of a product that has one", async ({
  page,
}) => {
  await open(page, pricer);
  // Customers pay the region price, ৳4,500; the save removes it.
  await price(page, "Acme Dome 4MP").fill("4400");
  await expect(row(page, "Acme Dome 4MP")).not.toContainText("Below cost");
  await bar(page).getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(row(page, "Acme Dome 4MP")).toContainText("your role cannot see cost prices");
  await price(page, "Acme Dome 4MP").fill("4600");
  await bar(page).getByRole("button", { name: "Save" }).click();
  await expect(row(page, "Acme Dome 4MP")).toContainText("Saved");
});

test("call for price per row: on warns and deletes the price; off needs a price first", async ({
  page,
}) => {
  await open(page);
  await cfp(page, "Patch cord 02").check();
  await expect(row(page, "Patch cord 02")).toContainText(
    "Switching it on deletes the cash price and any special prices when you save.",
  );
  await cfp(page, "Clearview Recorder 16").uncheck();
  await expect(price(page, "Clearview Recorder 16")).toBeEnabled();
  // The row that needs a price is held back; the other one is saved, and the status says so.
  await bar(page).getByRole("button", { name: "Save" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "1 saved. 1 skipped: it needs a fix." }),
  ).toBeAttached();
  await expect(row(page, "Clearview Recorder 16")).toContainText(
    "Type a price, or switch call for price on.",
  );
  await expect(row(page, "Patch cord 02")).toContainText("Saved");
  await expect(bar(page)).toContainText("1 change");
  await expect(bar(page)).toContainText("1 row needs a fix");
  expect((await writes()).filter((l) => l.includes(NVR))).toEqual([]);
  expect(await variant("variant_01JG3Z8Q4W5E6R7T8Y9W0VPX02")).toMatchObject({
    cfp: true,
    shop: null,
  });
  await shot(page, "prices-cfp-fix");

  await price(page, "Clearview Recorder 16").fill("25000");
  await bar(page).getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").filter({ hasText: "1 saved." })).toBeAttached();
  // Switched off together with the price, in one save (issue 2355).
  expect((await writes()).filter((l) => l.includes(NVR))).toEqual([
    `POST /admin/variants/${NVR}/shop-price`,
  ]);
  expect(await posted(`/admin/variants/${NVR}/shop-price`)).toEqual({
    amount: 25000,
    remove_region: true,
    call_for_price: false,
    expected: expect.objectContaining({ call_for_price: true }),
  });
  expect(await variant(NVR)).toMatchObject({ cfp: false, shop: 25000 });
});

test("call for price off and the price fail together: call for price stays on, nothing changes", async ({
  page,
}) => {
  await open(page);
  await fakePost("/fake/answer", {
    method: "POST",
    path: `/admin/variants/${NVR}/shop-price`,
    status: 503,
    body: {},
  });
  await cfp(page, "Clearview Recorder 16").uncheck();
  await price(page, "Clearview Recorder 16").fill("25000");
  await bar(page).getByRole("button", { name: "Save" }).click();
  await expect(row(page, "Clearview Recorder 16")).toContainText(
    "Not saved: the shop's server did not answer",
  );
  await expect(price(page, "Clearview Recorder 16")).toHaveValue("25000");
  expect(await variant(NVR)).toMatchObject({ cfp: true, shop: null });
  expect((await writes()).filter((l) => l.includes(NVR))).toEqual([
    `POST /admin/variants/${NVR}/shop-price`,
  ]);

  // Saving again works, in one request again.
  await bar(page).getByRole("button", { name: "Save" }).click();
  await expect(row(page, "Clearview Recorder 16")).toContainText("Saved");
  expect(await variant(NVR)).toMatchObject({ cfp: false, shop: 25000 });
});

test("changed by someone else meanwhile: that row writes nothing and keeps the typed price", async ({
  page,
}) => {
  await open(page);
  await price(page, "Patch cord 03").fill("170");
  await price(page, "Patch cord 04").fill("180");
  await fakePost("/fake/prices/touch", { id: "variant_01JG3Z8Q4W5E6R7T8Y9W0VPX03", shop: 160 });
  await bar(page).getByRole("button", { name: "Save" }).click();
  await expect(row(page, "Patch cord 03")).toContainText(
    "Changed by someone else meanwhile: check the new price and save again.",
  );
  await expect(price(page, "Patch cord 03")).toHaveValue("170");
  await expect(row(page, "Patch cord 04")).toContainText("Saved");
  await expect(bar(page)).toContainText("1 change · 1 saved, 1 not saved.");
  expect(await variant("variant_01JG3Z8Q4W5E6R7T8Y9W0VPX03")).toMatchObject({ shop: 160 });
  expect((await writes()).some((l) => l.includes("VPX03"))).toBe(false);
  await shot(page, "prices-conflict");

  // The row now knows the new price: saving again writes it.
  await bar(page).getByRole("button", { name: "Save" }).click();
  await expect(row(page, "Patch cord 03")).toContainText("Saved");
  expect(await variant("variant_01JG3Z8Q4W5E6R7T8Y9W0VPX03")).toMatchObject({ shop: 170 });
});

test("a price the card price no longer fits: a card field with the suggestion, saved together", async ({
  page,
}) => {
  await open(page);
  // Card ৳4,000 over a price of ৳3,000: at ৳2,500 it must lie between ৳2,500 and ৳3,750.
  await price(page, "Bolt Bullet range · 2 MP").fill("2500");
  const r = row(page, "Bolt Bullet range · 2 MP");
  await expect(r).toContainText(
    "The card price ৳4,000 does not fit this price: a card price lies between ৳2,500 and ৳3,750.",
  );
  const card = page.getByRole("textbox", { name: "New card price of Bolt Bullet range · 2 MP" });
  // The same markup over the new price (4000 / 3000 × 2500).
  await expect(card).toHaveValue("3333");
  await shot(page, "prices-card");

  // A card price outside the limits holds the row back; the others save.
  await card.fill("3751");
  await expect(r).toContainText("Card price: whole taka from ৳2,500 to ৳3,750, or remove it.");
  await expect(card).toHaveAttribute("aria-invalid", "true");
  await price(page, "Patch cord 05").fill("155");
  await bar(page).getByRole("button", { name: "Save" }).click();
  await expect(row(page, "Patch cord 05")).toContainText("Saved");
  await expect(bar(page)).toContainText("1 change");
  expect((await writes()).some((l) => l.includes("VP201"))).toBe(false);

  await card.fill("2800");
  await bar(page).getByRole("button", { name: "Save" }).click();
  await expect(r).toContainText("Saved");
  expect(await posted(`/admin/variants/${BUL2}/shop-price`)).toEqual({
    amount: 2500,
    remove_region: true,
    card_amount: 2800,
    expected: expect.objectContaining({ call_for_price: false }),
  });
  expect(await variant(BUL2)).toMatchObject({ shop: 2500, card: 2800 });
});

test("a card price chosen for one price goes when the price changes", async ({ page }) => {
  await open(page, pricer);
  await price(page, "Bolt Bullet range · 2 MP").fill("2000");
  const card = page.getByRole("textbox", { name: "New card price of Bolt Bullet range · 2 MP" });
  await card.fill("2800");
  await price(page, "Bolt Bullet range · 2 MP").fill("2400");
  // The suggestion for the new price: 4000 / 3000 × 2400.
  await expect(card).toHaveValue("3200");
});

test("the card price can be removed instead, in the same save", async ({ page }) => {
  await open(page);
  await price(page, "Bolt Bullet range · 2 MP").fill("2500");
  await page
    .getByRole("checkbox", { name: "Remove the card price of Bolt Bullet range · 2 MP instead" })
    .click();
  await expect(
    page.getByRole("textbox", { name: "New card price of Bolt Bullet range · 2 MP" }),
  ).toBeDisabled();
  await bar(page).getByRole("button", { name: "Save" }).click();
  await expect(row(page, "Bolt Bullet range · 2 MP")).toContainText("Saved");
  expect(await variant(BUL2)).toMatchObject({ shop: 2500, card: null });
});

test("filters live in the URL; changing page with unsaved changes asks first; Discard", async ({
  page,
}) => {
  // More brands than one page (issue 2339): the Brand filter searches them on the server.
  await fakePost("/fake/brands", { fillers: 60 });
  await open(page);
  const brand = page.getByRole("combobox", { name: "Brand" });
  await brand.fill("bolt");
  await page.getByRole("option", { name: /^Bolt Networks/ }).click();
  await expect(page).toHaveURL(/brand=brand_01JG3Z8Q4W5E6R7T8Y9W0V1B02/);
  await expect(price(page, "Bolt Bullet range · 2 MP")).toBeVisible();
  await expect(price(page, "Acme Dome 4MP")).toHaveCount(0);
  // A shared link names its brand, though it is not on the first page of brands.
  await page.reload();
  await expect(brand).toHaveValue("Bolt Networks");
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page).toHaveURL(/\/catalogue\/prices$/);

  await page.getByLabel("No price only").click();
  await expect(page).toHaveURL(/needs=no_price/);
  await expect(price(page, "Clearview Cable")).toBeVisible();
  await expect(price(page, "Acme Dome 4MP")).toHaveCount(0);
  await page.getByLabel("No price only").click();
  await expect(page).not.toHaveURL(/needs=/);

  await price(page, "Acme Dome 4MP").fill("5100");
  let asked = 0;
  page.once("dialog", (d) => {
    asked += 1;
    void d.dismiss();
  });
  await page.getByRole("link", { name: "Next page" }).click();
  expect(asked).toBe(1);
  await expect(page).not.toHaveURL(/page=2/);
  await expect(price(page, "Acme Dome 4MP")).toHaveValue("5100");

  page.once("dialog", (d) => void d.accept());
  await page.getByRole("link", { name: "Next page" }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect(price(page, "Patch cord 52")).toBeVisible();
  await expect(bar(page)).toHaveCount(0);

  await price(page, "Patch cord 52").fill("175");
  await bar(page).getByRole("button", { name: "Discard" }).click();
  await expect(price(page, "Patch cord 52")).toHaveValue("150");
  await expect(bar(page)).toHaveCount(0);
  expect(await writes()).toEqual([]);
});

test("a role that may only see prices: no fields; without prices.view: no menu item, no screen", async ({
  page,
}) => {
  await open(page, viewer);
  await expect(page.getByText("Your role can see prices but not change them.")).toBeVisible();
  await expect(page.getByRole("textbox", { name: /^Price of/ })).toHaveCount(0);
  await expect(page.getByRole("cell", { name: "৳4,500" })).toBeVisible();
  await expect(cfp(page, "Acme Dome 4MP")).toBeDisabled();
  await shot(page, "prices-read-only");

  await open(page, writer);
  await expect(page.getByRole("heading", { name: "Your role does not allow this" })).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Admin" }).getByRole("link", { name: "Prices" }),
  ).toHaveCount(0);
});

test("states: API down with Retry, and no match with Clear filters", async ({ page }) => {
  await fakePost("/fake/answer", {
    method: "GET",
    path: "/admin/products-overview",
    status: 503,
    body: {},
  });
  await open(page);
  await expect(
    page.getByRole("alert").filter({ hasText: "The shop's server does not answer" }),
  ).toBeVisible();
  await shot(page, "prices-api-down");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(price(page, "Acme Dome 4MP")).toBeVisible();

  await open(page, manager, "?q=nothing-like-this");
  await expect(page.getByText("No products match these filters")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).first().click();
  await expect(price(page, "Acme Dome 4MP")).toBeVisible();
});

test("offline a save fails at once, and is not sent by itself later (issue 2437)", async ({
  page,
}) => {
  await open(page);
  await price(page, "Patch cord 03").fill("170");
  await page.context().setOffline(true);
  await bar(page).getByRole("button", { name: "Save" }).click();
  await expect(bar(page)).toContainText("0 saved, 1 not saved.");
  await page.context().setOffline(false);
  await page.waitForTimeout(300);
  const log = (await (await fetch(`${fake}/log`)).json()) as string[];
  expect(log.filter((l) => /^POST .*\/variants\//.test(l))).toEqual([]);
  await bar(page).getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").filter({ hasText: "1 saved." })).toBeAttached();
});
