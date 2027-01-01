import { expect, test, type Page } from "@playwright/test";

// Issue 2391: Promotions (campaigns, flash deals, coupons) on the fake API (e2e/fake-promotions.mjs).
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const ALL = [
  "catalogue.view",
  "catalogue.edit",
  "prices.view",
  "prices.edit",
  "cost.view",
  "cost.edit",
];
const owner = { role: "owner", permissions: ALL, hidden_menu: [] };
// Medusa's promotions menu is Owner only, so it is hidden for everyone else.
const manager = {
  role: "manager",
  permissions: ["catalogue.view", "prices.view", "prices.edit", "cost.view"],
  hidden_menu: ["/promotions"],
};
const showroom = {
  role: "sales_showroom",
  permissions: ["catalogue.view", "prices.view"],
  hidden_menu: ["/promotions"],
};
// Sees prices and costs, changes nothing.
const accounts = {
  role: "accounts",
  permissions: ["catalogue.view", "prices.view", "cost.view"],
  hidden_menu: ["/promotions"],
};
const writer = {
  role: "writer",
  permissions: ["catalogue.view"],
  hidden_menu: ["/promotions", "/price-lists"],
};

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

async function open(page: Page, as: Record<string, unknown>, path = "/promotions") {
  await fetch(`${fake}/fake/me`, { method: "POST", body: JSON.stringify(as) });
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
  await page.goto(path);
}

type State = {
  writes: string[];
  lists: {
    id: string;
    title: string;
    status: string;
    products: string[];
    metadata: Record<string, unknown> | null;
  }[];
  promotions: {
    id: string;
    code: string;
    status: string;
    application_method: { type: string; value: number };
    rules: { attribute: string; values: { value: string }[] }[];
    campaign: { ends_at: string | null } | null;
  }[];
  campaigns: unknown[];
};
const state = async (): Promise<State> => (await fetch(`${fake}/fake/promotions`)).json();

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) {
    await page.screenshot({
      path: `${dir}/${process.env.CLIENT ?? "x"}-${name}.png`,
      fullPage: true,
    });
  }
}

async function noSideScroll(page: Page) {
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(page.viewportSize()!.width);
}

const DOME = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B";
const BULLET = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2C";

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("the Owner sees campaigns, flash deals and coupons; bulk and group lists stay out", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page, owner);
  await expect(page.getByRole("heading", { name: "Promotions", level: 1 })).toBeVisible();
  await expect(page.getByText("2 running · 1 scheduled")).toBeVisible();
  await expect(page.getByText(/Offers don't add up/)).toBeVisible();
  const table = page.getByRole("table", { name: "Sale campaigns" });
  await expect(table.getByRole("row")).toHaveCount(5); // header + 4
  await expect(table.getByRole("link", { name: "Eid camera sale" })).toBeVisible();
  await expect(table.getByText("5% off")).toBeVisible();
  await expect(table.getByText("1 brand")).toBeVisible();
  await expect(table.getByText("Winter sale (old admin)")).toBeVisible();
  await expect(table.getByText("Bulk pricing")).toHaveCount(0);
  await expect(table.getByText("Dealers")).toHaveCount(0);
  await expect(page.getByText("Midnight flash").first()).toBeVisible(); // the home-page tile
  await shot(page, "promotions-1440");

  await page.getByRole("tab", { name: "Flash deals" }).click();
  await expect(page).toHaveURL(/tab=flash/);
  const deals = page.getByRole("table", { name: "Flash deals" });
  await expect(deals.getByText("1 product · 38 of 50")).toBeVisible();
  await expect(deals.getByText("On the home page now")).toBeVisible();
  await expect(deals.getByText("Scheduled")).toBeVisible();
  await expect(deals.getByText(/Starts in 9d/)).toBeVisible();
  await shot(page, "promotions-flash-1440");

  await page.getByRole("tab", { name: "Coupons" }).click();
  const coupons = page.getByRole("table", { name: "Coupons" });
  await expect(coupons.getByRole("link", { name: "WELCOME10" })).toBeVisible();
  await expect(coupons.getByRole("row").filter({ hasText: "EID300" })).toContainText("৳2,000");
  // A free-delivery promotion is not a coupon this screen edits.
  await expect(coupons.getByRole("link", { name: "FREESHIP" })).toHaveCount(0);
  await shot(page, "promotions-coupons-1440");

  // Opened directly, the bulk prices and a customer group's list are read-only (review of #2393).
  for (const n of ["0005", "0006"]) {
    await open(page, owner, `/promotions/campaigns/plist_01JG3Z8Q4W5E6R7T8Y9W0V${n}`);
    await expect(page.getByText(/not a campaign made here/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Save campaign" })).toHaveCount(0);
  }
});

test("a Manager makes a campaign from a brand: live preview, margin left out, saved", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page, manager);
  // The rail follows the price-lists menu, not Medusa's Owner-only promotions menu.
  await expect(
    page.getByRole("navigation").getByRole("link", { name: "Promotions" }).first(),
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: "Coupons" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "New coupon" })).toHaveCount(0);
  await page.getByRole("link", { name: "New campaign" }).click();
  await expect(page.getByRole("heading", { name: "New campaign", level: 1 })).toBeVisible();

  const save = page.getByRole("button", { name: "Save campaign" });
  await expect(save).toBeDisabled();
  await page.getByRole("textbox", { name: "Name" }).fill("Acme week");
  await save.click();
  await expect(page.getByText("Choose at least one brand, category or product.")).toBeVisible();
  await expect(page.getByText("Type a whole number from 1 to 90.")).toBeVisible();

  await page.getByRole("combobox", { name: "Brands" }).click();
  await page.getByRole("option", { name: "Acme Vision" }).click();
  await page.getByRole("textbox", { name: "Percent off (1–90)" }).fill("10");
  const preview = page.getByRole("region", { name: "Live preview" });
  await expect(preview.getByText("1 product on sale")).toBeVisible();
  await expect(preview.getByText("Acme Bullet range")).toBeVisible();
  await expect(preview.getByText("৳29,610")).toBeVisible();
  await expect(preview.getByText("1 below your minimum margin: left out")).toBeVisible();
  await expect(preview.getByText("Acme Dome 4MP")).toBeVisible(); // named: the Manager sees costs
  await expect(preview.getByText("Lowest margin")).toBeVisible();
  // Only the Owner can include them.
  await expect(page.getByText("Include the products below the margin")).toHaveCount(0);
  await shot(page, "campaign-new-1440");

  await save.click();
  // Asked first, with what the preview worked out.
  const dialog = page.getByRole("dialog", { name: "Save this campaign?" });
  await expect(dialog.getByText("1 product gets 10% off.")).toBeVisible();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(/\/promotions\/campaigns\/plist_/);
  await expect(page.getByRole("heading", { name: "Acme week", level: 1 })).toBeVisible();
  // Made switched off, filled, then switched on.
  const writes = (await state()).writes;
  expect(writes[0]).toBe("POST /admin/price-lists");
  expect(writes[1]).toMatch(/\/campaign$/);
  expect(writes.at(-1)).toMatch(/^POST \/admin\/price-lists\/plist_\w+$/);
  const made = (await state()).lists.find((l) => l.title === "Acme week")!;
  expect(made.products).toEqual([BULLET]);
  expect(made.metadata?.price_campaign).toMatchObject({
    brand_ids: ["brand_01JG3Z8Q4W5E6R7T8Y9W0V1B01"],
    type: "percentage",
    value: 10,
  });
  await expect(save).toBeDisabled(); // nothing changed since the save
});

test("search once, pick several products: the results stay and each shows its name", async ({
  page,
}) => {
  await open(page, owner, "/promotions/campaigns/new");
  const box = page.getByRole("combobox", { name: "Also these products" });
  await box.fill("acme");
  const options = page.getByRole("option", { name: /Acme/ });
  await expect(options.nth(1)).toBeVisible();
  const found = await options.count();
  await options.nth(0).click();
  await expect(box).toHaveValue("");
  await expect(options).toHaveCount(found);
  await options.nth(1).click();
  await expect(options).toHaveCount(found);
  await expect(page.getByText(/^prod_/)).toHaveCount(0);
});

test("the Owner includes products below the margin with a reason, and makes it a flash deal", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page, owner, "/promotions/campaigns/new");
  await page.getByRole("textbox", { name: "Name" }).fill("Clearance");
  await page.getByRole("combobox", { name: "Also these products" }).fill("acme");
  await page.getByRole("option", { name: /Acme Dome 4MP/ }).click();
  await page.getByRole("radio", { name: "৳ off" }).click();
  await page.getByRole("textbox", { name: "Taka off each product" }).fill("12000");
  await expect(page.getByText("1 below your minimum margin: left out")).toBeVisible();
  await page.getByRole("checkbox", { name: /Include the products below the margin/ }).check();
  await page.getByRole("switch", { name: /Show as flash deal/ }).check();
  await page.getByRole("textbox", { name: "Deal quantity per product" }).fill("20");
  await page.getByRole("button", { name: "Save campaign" }).click();
  await expect(page.getByText("A flash deal needs a start and an end.")).toBeVisible();
  await expect(page.getByText("Write a reason of 3 letters or more.")).toBeVisible();
  await page.getByRole("textbox", { name: "Reason" }).fill("Old stock");
  await page.getByLabel("Starts (Dhaka time)").fill("2027-02-01T10:00");
  await page.getByLabel("Ends (Dhaka time)").fill("2027-02-03T23:59");
  await page.getByRole("button", { name: "Save campaign" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(/\/promotions\/campaigns\/plist_/);
  const made = (await state()).lists.find((l) => l.title === "Clearance")!;
  expect(made.products).toEqual([DOME]);
  expect(made.metadata).toMatchObject({
    flash_deal: true,
    flash_quantities: { [DOME]: 20 },
    price_campaign: { include_below_margin: true, type: "amount", value: 12000 },
  });
  // Read back: the chosen product by name, the deal and its quantity.
  await expect(page.getByText("Acme Dome 4MP").first()).toBeVisible();
  await expect(page.getByRole("switch", { name: /Show as flash deal/ })).toBeChecked();
  await expect(page.getByRole("textbox", { name: "Deal quantity per product" })).toHaveValue("20");
});

test("prices.view with cost.view reads campaigns only; without cost.view the screen is refused", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page, accounts);
  await expect(page.getByRole("link", { name: "New campaign" })).toHaveCount(0);
  await page.getByRole("link", { name: "Eid camera sale" }).click();
  await expect(page.getByText("Your role can see campaigns but not change them.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save campaign" })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Name" })).toBeDisabled();
  await expect(
    page.getByRole("region", { name: "Live preview" }).getByText("2 products on sale"),
  ).toBeVisible();

  // Prices without costs: no Promotions at all, as on the API.
  await open(page, showroom);
  await expect(page.getByText("Your role does not allow this")).toBeVisible();
  await expect(page.getByRole("navigation").getByRole("link", { name: "Promotions" })).toHaveCount(
    0,
  );
  await open(page, showroom, "/promotions/coupons/new");
  await expect(page.getByText("Your role does not allow this")).toBeVisible();
  await open(page, writer);
  await expect(page.getByText("Your role does not allow this")).toBeVisible();
});

test("editing a running campaign: switched off, new prices, then on again; a new name alone stays on", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const EID = "plist_01JG3Z8Q4W5E6R7T8Y9W0V0001";
  await open(page, manager, `/promotions/campaigns/${EID}`);
  const save = page.getByRole("button", { name: "Save campaign" });
  // A new name alone: saved at once, the prices untouched.
  await page.getByRole("textbox", { name: "Name" }).fill("Eid camera sale 2");
  await save.click();
  await expect(page.getByRole("heading", { name: "Eid camera sale 2", level: 1 })).toBeVisible();
  expect((await state()).writes).toEqual([`POST /admin/price-lists/${EID}`]);

  // 5% → 10% and a later end: confirmed; off with the dates, the fill, on again.
  await page.getByRole("textbox", { name: "Percent off (1–90)" }).fill("10");
  await page.getByLabel("Ends (Dhaka time)").fill("2027-03-01T23:59");
  await expect(
    page.getByRole("region", { name: "Live preview" }).getByText("1 product on sale"),
  ).toBeVisible();
  await save.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/switched off for a moment/)).toBeVisible();
  await expect(dialog.getByText(/also any added to it in the old admin/)).toBeVisible();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect
    .poll(async () => (await state()).writes.slice(1))
    .toEqual([
      `POST /admin/price-lists/${EID}`,
      `POST /admin/price-lists/${EID}/campaign`,
      `POST /admin/price-lists/${EID}`,
    ]);
  const list = (await state()).lists.find((l) => l.id === EID)!;
  expect([list.status, list.products]).toEqual(["active", [BULLET]]);
});

/** A change made elsewhere (another tab, the old admin), straight to the fake API. */
async function changeElsewhere(id: string, body: Record<string, unknown>) {
  const res = await fetch(`${fake}/admin/price-lists/${id}`, {
    method: "POST",
    headers: { authorization: "Bearer test" },
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(200);
}

test("a save never writes over a change made elsewhere, and sends only what staff changed", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const EID = "plist_01JG3Z8Q4W5E6R7T8Y9W0V0001";
  await open(page, manager, `/promotions/campaigns/${EID}`);
  await expect(page.getByText("Sale campaign · Running")).toBeVisible();
  // Switched off in another tab while this page is open.
  await changeElsewhere(EID, { status: "draft" });
  await page.getByRole("textbox", { name: "Name" }).fill("Eid camera sale 2");
  await page.getByRole("button", { name: "Save campaign" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Someone changed this campaign" }),
  ).toBeVisible();
  expect((await state()).writes).toEqual([`POST /admin/price-lists/${EID}`]);
  expect((await state()).lists.find((l) => l.id === EID)!.status).toBe("draft");

  await page.getByRole("button", { name: "Load it again" }).click();
  await expect(page.getByText("Sale campaign · Off")).toBeVisible();
  await page.getByRole("textbox", { name: "Name" }).fill("Eid camera sale 2");
  await page.getByRole("button", { name: "Save campaign" }).click();
  await expect
    .poll(async () => (await state()).lists.find((l) => l.id === EID)!.title)
    .toBe("Eid camera sale 2");
  const sent = await (await fetch(`${fake}/fake/body?path=/admin/price-lists/${EID}`)).json();
  expect(sent).toEqual({
    title: "Eid camera sale 2",
    description: "Eid camera sale 2",
    expected_version: expect.stringMatching(/^[0-9a-f]{32}\.[0-9a-f]{32}$/),
  });
  expect((await state()).lists.find((l) => l.id === EID)!.status).toBe("draft");
});

test("two people save one campaign: the second one's save does not write over the first's", async ({
  page,
}) => {
  const EID = "plist_01JG3Z8Q4W5E6R7T8Y9W0V0001";
  const now = async () => (await state()).lists.find((l) => l.id === EID)!;
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page, manager, `/promotions/campaigns/${EID}`);
  const percent = page.getByRole("textbox", { name: "Percent off (1–90)" });
  const save = page.getByRole("button", { name: "Save campaign" });
  const savePrices = async (value: string) => {
    await percent.fill(value);
    await expect(
      page.getByRole("region", { name: "Live preview" }).getByText(/products? on sale/),
    ).toBeVisible();
    await save.click();
    await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  };
  /** Another person's rename lands just before this page's next write of that address. */
  const theirsBefore = async (path: string, title: string) => {
    let landed = false;
    await page.route(`**/api/admin/price-lists/${EID}${path}`, async (route) => {
      if (landed || route.request().method() !== "POST") return route.fallback();
      landed = true;
      await changeElsewhere(EID, { title });
      return route.fallback();
    });
  };

  await theirsBefore("", "Theirs");
  await savePrices("10");
  const alert = page.getByRole("alert").filter({ hasText: "Someone changed this campaign" });
  await expect(alert).toContainText("Nothing was saved");
  await expect(save).toBeDisabled();
  await expect(percent).toHaveValue("10");
  expect([(await now()).title, (await now()).status]).toEqual(["Theirs", "active"]);

  // Once the save has switched it off for the new prices: the page says so, and shows it.
  await page.getByRole("button", { name: "Load it again" }).click();
  await expect(percent).toHaveValue("5");
  await theirsBefore("/campaign", "Theirs again");
  await savePrices("10");
  await expect(alert).toContainText("switched off now");
  await expect(page.getByText("Sale campaign · Off")).toBeVisible();
  await expect(save).toBeDisabled();
  expect((await now()).metadata?.price_campaign).toMatchObject({ value: 5 });
  await shot(page, "campaign-changed-while-saving-1440");
  await page.setViewportSize({ width: 390, height: 844 });
  await noSideScroll(page);
  await shot(page, "campaign-changed-while-saving-390");
  await page.setViewportSize({ width: 1440, height: 1000 });

  // Loaded again, it can be finished.
  await page.getByRole("button", { name: "Load it again" }).click();
  await expect(percent).toHaveValue("5");
  await page.getByRole("switch", { name: /Switched on/ }).check();
  await savePrices("10");
  await expect.poll(async () => (await now()).status).toBe("active");
  expect((await now()).metadata?.price_campaign).toMatchObject({ value: 10 });
  expect((await now()).title).toBe("Theirs again");
});

test("a colleague's prices that land while a save is refused are not written over by the retry", async ({
  page,
}) => {
  const EID = "plist_01JG3Z8Q4W5E6R7T8Y9W0V0001";
  const now = async () => (await state()).lists.find((l) => l.id === EID)!;
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page, manager, `/promotions/campaigns/${EID}`);
  await page.getByRole("textbox", { name: "Percent off (1–90)" }).fill("10");
  await expect(
    page.getByRole("region", { name: "Live preview" }).getByText("1 product on sale"),
  ).toBeVisible();
  await page.route(`**/api/admin/price-lists/${EID}/campaign`, async (route) => {
    await changeElsewhere(EID, { by_hand: 1 });
    return route.fulfill({ status: 409, json: { message: "Another save is running" } });
  });
  const save = page.getByRole("button", { name: "Save campaign" });
  await save.click();
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Someone changed this campaign" }),
  ).toContainText("switched off now");
  await expect(save).toBeDisabled();
  expect((await now()).status).toBe("draft");
  expect((await now()).metadata?.price_campaign).toMatchObject({ value: 5 });
});

test("a refill that stops half way keeps the campaign Off until a save finishes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const EID = "plist_01JG3Z8Q4W5E6R7T8Y9W0V0001";
  await open(page, manager, `/promotions/campaigns/${EID}`);
  await fetch(`${fake}/fake/promotions`, {
    method: "POST",
    body: JSON.stringify({ failFill: true }),
  });
  const percent = page.getByRole("textbox", { name: "Percent off (1–90)" });
  await percent.fill("10");
  await expect(
    page.getByRole("region", { name: "Live preview" }).getByText("1 product on sale"),
  ).toBeVisible();
  const save = page.getByRole("button", { name: "Save campaign" });
  await save.click();
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  const off = page.getByRole("alert").filter({ hasText: "is switched off now" });
  await expect(off).toBeVisible();
  expect((await state()).lists.find((l) => l.id === EID)!.status).toBe("draft");
  await expect(page.getByText("Sale campaign · Off")).toBeVisible();
  // Typing keeps it; back to the old discount, Save still finishes the job.
  await percent.fill("5");
  await expect(off).toBeVisible();
  await expect(save).toBeEnabled();
  await fetch(`${fake}/fake/promotions`, {
    method: "POST",
    body: JSON.stringify({ failFill: false }),
  });
  await save.click();
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect
    .poll(async () => (await state()).lists.find((l) => l.id === EID)!.status)
    .toBe("active");
  await expect(off).toBeHidden();
});

test("an ended campaign given a later end is confirmed and refilled before it sells", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const EID = "plist_01JG3Z8Q4W5E6R7T8Y9W0V0001";
  // Still switched on, but its end has passed.
  await open(page, owner, "/promotions");
  await changeElsewhere(EID, { ends_at: "2026-12-20T17:59:00.000Z" });
  const before = (await state()).writes.length;
  await open(page, manager, `/promotions/campaigns/${EID}`);
  await page.getByLabel("Ends (Dhaka time)").fill("2027-12-31T23:59");
  await expect(
    page.getByRole("region", { name: "Live preview" }).getByText(/products? on sale/),
  ).toBeVisible();
  await page.getByRole("button", { name: "Save campaign" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect
    .poll(async () => (await state()).writes.slice(before))
    .toEqual([
      `POST /admin/price-lists/${EID}`,
      `POST /admin/price-lists/${EID}/campaign`,
      `POST /admin/price-lists/${EID}`,
    ]);
  expect((await state()).lists.find((l) => l.id === EID)!.status).toBe("active");
});

test("a failed preview offers Try again; Save waits for it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const EID = "plist_01JG3Z8Q4W5E6R7T8Y9W0V0001";
  await open(page, manager, `/promotions/campaigns/${EID}`);
  await fetch(`${fake}/fake/promotions`, {
    method: "POST",
    body: JSON.stringify({ failPreview: true }),
  });
  await page.getByRole("textbox", { name: "Percent off (1–90)" }).fill("10");
  const retry = page.getByRole("button", { name: "Try again" });
  await expect(retry).toBeVisible();
  await fetch(`${fake}/fake/promotions`, {
    method: "POST",
    body: JSON.stringify({ failPreview: false }),
  });
  await retry.click();
  await expect(
    page.getByRole("region", { name: "Live preview" }).getByText("1 product on sale"),
  ).toBeVisible();
  await expect(retry).toBeHidden();
});

test("a flash deal's one quantity caps the products a fill adds", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const MIDNIGHT = "plist_01JG3Z8Q4W5E6R7T8Y9W0V0002";
  await open(page, owner, `/promotions/campaigns/${MIDNIGHT}`);
  await expect(page.getByRole("textbox", { name: "Deal quantity per product" })).toHaveValue("50");
  await page.getByRole("radio", { name: "% off" }).click();
  await page.getByRole("textbox", { name: "Percent off (1–90)" }).fill("5");
  await page.getByRole("combobox", { name: "Brands" }).click();
  await page.getByRole("option", { name: "Acme Vision" }).click();
  await expect(
    page.getByRole("region", { name: "Live preview" }).getByText("2 products on sale"),
  ).toBeVisible();
  await fetch(`${fake}/fake/promotions`, {
    method: "POST",
    body: JSON.stringify({ capWarning: true }),
  });
  await page.getByRole("button", { name: "Save campaign" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect
    .poll(
      async () => (await state()).lists.find((l) => l.id === MIDNIGHT)!.metadata?.flash_quantities,
    )
    .toEqual({ [BULLET]: 50, [DOME]: 50 });
  // The server could not check the caps after the fill: staff are told.
  await expect(page.getByText(/sold-out check could not run/)).toBeVisible();
  expect((await state()).lists.find((l) => l.id === MIDNIGHT)!.status).toBe("active");
});

test("a failed fill keeps the form, the new list stays off, and the retry uses it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page, manager, "/promotions/campaigns/new");
  await fetch(`${fake}/fake/promotions`, {
    method: "POST",
    body: JSON.stringify({ failFill: true }),
  });
  await page.getByRole("textbox", { name: "Name" }).fill("Retry sale");
  await page.getByRole("combobox", { name: "Brands" }).click();
  await page.getByRole("option", { name: "Acme Vision" }).click();
  await page.getByRole("textbox", { name: "Percent off (1–90)" }).fill("10");
  await expect(page.getByText("1 product on sale")).toBeVisible();
  const save = page.getByRole("button", { name: "Save campaign" });
  await save.click();
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "could not be saved" })).toBeVisible();
  // The list it made is this page's now: its address and its name (issue 2429).
  await expect(page).toHaveURL(/\/promotions\/campaigns\/plist_/);
  await expect(page.getByRole("heading", { level: 1, name: "Retry sale" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Name" })).toHaveValue("Retry sale");
  const kept = (await state()).lists.filter((l) => l.title === "Retry sale");
  expect(kept.map((l) => l.status)).toEqual(["draft"]);

  await fetch(`${fake}/fake/promotions`, {
    method: "POST",
    body: JSON.stringify({ failFill: false }),
  });
  await save.click();
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(/\/promotions\/campaigns\/plist_/);
  // The saved campaign's page: nothing left to save.
  await expect(page.getByText(/Sale campaign · Running/)).toBeVisible();
  await expect(save).toBeDisabled();
  const after = (await state()).lists.filter((l) => l.title === "Retry sale");
  expect(after.map((l) => [l.status, l.products])).toEqual([["active", [BULLET]]]);
});

test("different deal quantities stay as they are unless staff type one", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const EID = "plist_01JG3Z8Q4W5E6R7T8Y9W0V0001";
  await open(page, owner, "/promotions");
  // Dome has a cap of 10, Bullet none (set in the old admin's card).
  const res = await fetch(`${fake}/admin/price-lists/${EID}/flash-deal`, {
    method: "POST",
    headers: { authorization: "Bearer test" },
    body: JSON.stringify({ flash_deal: true, quantities: { [DOME]: 10 } }),
  });
  expect(res.status).toBe(200);
  await open(page, owner, `/promotions/campaigns/${EID}`);
  const quantity = page.getByRole("textbox", { name: "Deal quantity per product" });
  await expect(quantity).toHaveValue("");
  await expect(page.getByText(/different deal quantities/)).toBeVisible();
  await page.getByRole("textbox", { name: "Name" }).fill("Eid camera sale, renamed");
  await page.getByRole("button", { name: "Save campaign" }).click();
  await expect
    .poll(async () => (await state()).lists.find((l) => l.id === EID)!.title)
    .toBe("Eid camera sale, renamed");
  const list = (await state()).lists.find((l) => l.id === EID)!;
  expect(list.metadata?.flash_quantities).toEqual({ [DOME]: 10 });
  await expect(page.getByRole("button", { name: "Save campaign" })).toBeDisabled();

  // Typed: one number for all.
  await quantity.fill("30");
  await page.getByRole("button", { name: "Save campaign" }).click();
  await expect
    .poll(async () => (await state()).lists.find((l) => l.id === EID)!.metadata?.flash_quantities)
    .toEqual({ [DOME]: 30, [BULLET]: 30 });
});

test("a coupon follows chapter 6: minimum order for an amount off, no usage limit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page, owner, "/promotions?tab=coupons");
  await page.getByRole("link", { name: "New coupon" }).first().click();
  await page.getByRole("textbox", { name: "Code" }).fill("eid 500");
  await expect(page.getByRole("textbox", { name: "Code" })).toHaveValue("EID500");
  await page.getByRole("radio", { name: "৳ off the order" }).click();
  await page.getByRole("textbox", { name: "Taka off the order" }).fill("500");
  await page.getByRole("button", { name: "Save coupon" }).click();
  await expect(page.getByText("An amount off needs a minimum order")).toBeVisible();
  await page.getByRole("textbox", { name: "Minimum order (৳)" }).fill("800");
  await expect(page.getByText("Make the minimum order at least twice the discount.")).toBeVisible();
  await page.getByRole("textbox", { name: "Minimum order (৳)" }).fill("3000");
  await page.getByLabel("Ends (Dhaka time)").fill("2027-02-10T23:59");
  await expect(page.getByText("No usage limit for now")).toBeVisible();
  await shot(page, "coupon-new-1440");
  await page.getByRole("button", { name: "Save coupon" }).click();
  await expect(page).toHaveURL(/\/promotions\/coupons\/promo_/);
  const coupon = (await state()).promotions.find((p) => p.code === "EID500")!;
  expect(coupon).toMatchObject({
    status: "draft",
    application_method: { type: "fixed", value: 500 },
    campaign: { ends_at: "2027-02-10T17:59:00.000Z" },
  });
  expect(coupon.rules).toEqual([
    expect.objectContaining({ attribute: "original_item_total", values: [{ value: "3000" }] }),
  ]);
  const created = await (await fetch(`${fake}/fake/body?path=/admin/promotions`)).json();
  expect(JSON.stringify(created)).not.toMatch(/limit/);

  // A big discount switched on is refused by the margin guard; the Owner goes on with a reason.
  await page.getByRole("link", { name: "Promotions" }).first().click();
  await open(page, owner, "/promotions/coupons/new");
  await page.getByRole("textbox", { name: "Code" }).fill("BIG45");
  await page.getByRole("textbox", { name: "Percent off (1–90)" }).fill("45");
  await page.getByRole("combobox", { name: "Status" }).selectOption("active");
  await page.getByRole("button", { name: "Save coupon" }).click();
  await expect(page).toHaveURL(/\/promotions\/coupons\/promo_\w+\?failed=below/);
  await expect(page.getByText(/Not switched on/)).toBeVisible();
  // The form as typed, not the draft the server kept.
  await expect(page.getByRole("combobox", { name: "Status" })).toHaveValue("active");
  await page.getByRole("textbox", { name: "Why (goes to the activity log)" }).fill("Launch day");
  await page.getByRole("button", { name: "Switch on anyway" }).click();
  await expect
    .poll(async () => (await state()).promotions.find((p) => p.code === "BIG45")?.status)
    .toBe("active");
  await expect(page.getByText(/Not switched on/)).toBeHidden();
  // What it said is no longer true: the page drops `?failed=`.
  await expect(page).toHaveURL(/\/promotions\/coupons\/promo_\w+$/);
});

test("switching a coupon off goes first, so its new discount never runs", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const WELCOME = "promo_01JG3Z8Q4W5E6R7T8Y9W0V0001";
  await open(page, owner, `/promotions/coupons/${WELCOME}`);
  // 45% would be refused while switched on (the margin guard); switched off first, it is not.
  await page.getByRole("textbox", { name: "Percent off (1–90)" }).fill("45");
  await page.getByRole("combobox", { name: "Status" }).selectOption("inactive");
  await page.getByRole("button", { name: "Save coupon" }).click();
  // Both writes landed (the status first, then the discount), then their order.
  await expect
    .poll(async () => {
      const coupon = (await state()).promotions.find((p) => p.id === WELCOME)!;
      return [coupon.status, coupon.application_method.value];
    })
    .toEqual(["inactive", 45]);
  expect((await state()).writes.slice(0, 2)).toEqual([
    `POST /admin/promotions/${WELCOME}`,
    `POST /admin/promotions/${WELCOME}`,
  ]);
  await expect(page.getByRole("alert").filter({ hasText: /coupon|margin/i })).toHaveCount(0);
});

/** A coupon change made elsewhere (another tab, the old admin), straight to the fake API. */
async function changeCoupon(id: string, body: Record<string, unknown>) {
  const res = await fetch(`${fake}/admin/promotions/${id}`, {
    method: "POST",
    headers: { authorization: "Bearer test" },
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(200);
}

test("a coupon changed elsewhere is not saved over: load it again, then change it", async ({
  page,
}) => {
  const WELCOME = "promo_01JG3Z8Q4W5E6R7T8Y9W0V0001";
  const now = async () => (await state()).promotions.find((p) => p.id === WELCOME)!;
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page, owner, `/promotions/coupons/${WELCOME}`);
    const percent = page.getByRole("textbox", { name: "Percent off (1–90)" });
    await percent.fill(width === 1440 ? "12" : "14");
    const theirs = width === 1440 ? 20 : 25;
    await changeCoupon(WELCOME, { application_method: { value: theirs } });
    const before = (await state()).writes.length;
    const save = page.getByRole("button", { name: "Save coupon" });
    await save.click();
    const alert = page.getByRole("alert").filter({ hasText: "Someone changed this coupon" });
    await expect(alert).toBeVisible();
    await expect(save).toBeDisabled();
    await expect(percent).toHaveValue(width === 1440 ? "12" : "14");
    expect((await state()).writes).toHaveLength(before);
    expect((await now()).application_method.value).toBe(theirs);
    await noSideScroll(page);
    await shot(page, `coupon-changed-elsewhere-${width}`);

    await alert.getByRole("button", { name: "Load it again" }).click();
    await expect(alert).toBeHidden();
    await expect(percent).toHaveValue(String(theirs));
    await percent.fill("15");
    await save.click();
    await expect.poll(async () => (await now()).application_method.value).toBe(15);
    await expect(alert).toBeHidden();
  }
});

test("a coupon save that stopped part way is finished by the next one, not taken for another's", async ({
  page,
}) => {
  const WELCOME = "promo_01JG3Z8Q4W5E6R7T8Y9W0V0001";
  const now = async () => (await state()).promotions.find((p) => p.id === WELCOME)!;
  await open(page, owner, `/promotions/coupons/${WELCOME}`);
  await page.getByRole("textbox", { name: "Percent off (1–90)" }).fill("12");
  await page.getByRole("textbox", { name: "Minimum order (৳)" }).fill("9000");
  // The minimum goes first and lands; the next write gets no answer.
  await fetch(`${fake}/fake/answer`, {
    method: "POST",
    body: JSON.stringify({
      method: "POST",
      path: `/admin/promotions/${WELCOME}`,
      status: 503,
      body: {},
    }),
  });
  const save = page.getByRole("button", { name: "Save coupon" });
  await save.click();
  await expect(page.getByText("The coupon is saved, but not all of the change.")).toBeVisible();
  await save.click();
  await expect.poll(async () => (await now()).application_method.value).toBe(12);
  // One minimum, not a second rule beside the one that landed.
  expect((await now()).rules).toEqual([
    expect.objectContaining({ attribute: "original_item_total", values: [{ value: "9000" }] }),
  ]);
  await expect(page.getByText("Someone changed this coupon")).toHaveCount(0);

  // Changed by someone else after such a stop: that is told.
  await page.reload();
  await page.getByRole("textbox", { name: "Percent off (1–90)" }).fill("13");
  await page.getByRole("textbox", { name: "Minimum order (৳)" }).fill("9500");
  await fetch(`${fake}/fake/answer`, {
    method: "POST",
    body: JSON.stringify({
      method: "POST",
      path: `/admin/promotions/${WELCOME}`,
      status: 503,
      body: {},
    }),
  });
  await save.click();
  await expect(page.getByText("The coupon is saved, but not all of the change.")).toBeVisible();
  await changeCoupon(WELCOME, { code: "WELCOME20" });
  await save.click();
  // The minimum of this page landed before theirs: "nothing was saved" would not be true.
  await expect(
    page.getByText(/Your change may be saved already, in part or in full/),
  ).toBeVisible();
  expect((await now()).code).toBe("WELCOME20");
  await page.getByRole("button", { name: "Load it again" }).click();
  await expect(page.getByRole("textbox", { name: "Code" })).toHaveValue("WELCOME20");
  await page.getByRole("textbox", { name: "Percent off (1–90)" }).fill("16");
  await changeCoupon(WELCOME, { code: "WELCOME30" });
  await save.click();
  await expect(page.getByText(/Nothing was saved/)).toBeVisible();
});

test("a coupon's first dates: a save that stops before they are linked is finished by the next", async ({
  page,
}) => {
  const EID300 = "promo_01JG3Z8Q4W5E6R7T8Y9W0V0002";
  const campaigns = async () => (await state()).campaigns.length;
  const before = await campaigns();
  await open(page, owner, `/promotions/coupons/${EID300}`);
  await page.getByLabel("Ends (Dhaka time)").fill("2099-01-05T10:00");
  // The campaign is made; the write that links it gets no answer.
  await page.route(`**/api/admin/promotions/${EID300}`, (route) =>
    route.request().postData()?.includes("campaign_id")
      ? route.fulfill({ status: 503, body: "{}" })
      : route.fallback(),
  );
  const save = page.getByRole("button", { name: "Save coupon" });
  await save.click();
  await expect(page.getByText("The coupon is saved, but not all of the change.")).toBeVisible();
  await page.unroute(`**/api/admin/promotions/${EID300}`);
  await save.click();
  const now = async () => (await state()).promotions.find((p) => p.id === EID300)!;
  await expect.poll(async () => (await now()).campaign?.ends_at).toMatch(/^2099-01-05T04:00/);
  await expect(page.getByText(/This code is taken/)).toHaveCount(0);
  expect(await campaigns()).toBe(before + 1);

  // A code that is taken is still said.
  await open(page, owner, "/promotions/coupons/new");
  await page.getByRole("textbox", { name: "Code" }).fill("WELCOME10");
  await page.getByRole("textbox", { name: "Percent off (1–90)" }).fill("5");
  await save.click();
  await expect(page.getByText(/This code is taken/)).toBeVisible();
});

test("a coupon someone else changes while it is being saved: the rest is not written over it", async ({
  page,
}) => {
  const WELCOME = "promo_01JG3Z8Q4W5E6R7T8Y9W0V0001";
  const now = async () => (await state()).promotions.find((p) => p.id === WELCOME)!;
  const save = page.getByRole("button", { name: "Save coupon" });
  const percent = page.getByRole("textbox", { name: "Percent off (1–90)" });
  await open(page, owner, `/promotions/coupons/${WELCOME}`);

  // The page's own writes follow each other: the minimum, the discount, the dates, the status.
  await percent.fill("12");
  await page.getByRole("textbox", { name: "Minimum order (৳)" }).fill("9000");
  await page.getByLabel("Ends (Dhaka time)").fill("2099-01-05T10:00");
  await page.getByRole("combobox", { name: "Status" }).selectOption("inactive");
  await save.click();
  await expect.poll(async () => (await now()).status).toBe("inactive");
  await expect.poll(async () => (await now()).campaign?.ends_at).toMatch(/^2099-01-05T04:00/);
  expect((await now()).application_method.value).toBe(12);
  await expect(page.getByText("Someone changed this coupon")).toHaveCount(0);

  // Theirs lands after the check and before the page's first write: nothing is written.
  const path = `**/api/admin/promotions/${WELCOME}`;
  const theirsFirst = async (value: number) => {
    let landed = false;
    await page.route(path, async (route) => {
      if (landed || route.request().method() !== "POST") return route.fallback();
      landed = true;
      await changeCoupon(WELCOME, { application_method: { value } });
      return route.fallback();
    });
  };
  await page.reload();
  await percent.fill("13");
  await theirsFirst(30);
  await save.click();
  await expect(page.getByText(/after you opened it. Nothing was saved/)).toBeVisible();
  await expect(save).toBeDisabled();
  await expect(percent).toHaveValue("13");
  expect((await now()).application_method.value).toBe(30);

  // After the first of its writes: the page says that a part was saved.
  await page.getByRole("button", { name: "Load it again" }).click();
  await expect(percent).toHaveValue("30");
  await percent.fill("14");
  await page.getByRole("textbox", { name: "Minimum order (৳)" }).fill("9500");
  await theirsFirst(31);
  await save.click();
  await expect(
    page.getByText(/Your change may be saved already, in part or in full/),
  ).toBeVisible();
  expect((await now()).application_method.value).toBe(31);
  await shot(page, "coupon-changed-while-saving-1440");

  // Loaded again, the change can be finished.
  await page.getByRole("button", { name: "Load it again" }).click();
  await expect(percent).toHaveValue("31");
  await expect(page.getByRole("textbox", { name: "Minimum order (৳)" })).toHaveValue("9500");
  await percent.fill("14");
  await save.click();
  await expect.poll(async () => (await now()).application_method.value).toBe(14);
});

test("a coupon write whose answer is lost counts as perhaps saved", async ({ page }) => {
  const WELCOME = "promo_01JG3Z8Q4W5E6R7T8Y9W0V0001";
  const now = async (id = WELCOME) => (await state()).promotions.find((p) => p.id === id)!;
  const save = page.getByRole("button", { name: "Save coupon" });
  const percent = page.getByRole("textbox", { name: "Percent off (1–90)" });
  const partly = page.getByText(/Your change may be saved already, in part or in full/);
  /** The server writes; the page gets no answer. */
  const loseAnswer = async (path: string) => {
    let lost = false;
    await page.route(`**/api/admin/promotions/${path}`, async (route) => {
      if (lost || route.request().method() !== "POST") return route.fallback();
      lost = true;
      const written = await fetch(`${fake}/admin/promotions/${path}`, {
        method: "POST",
        headers: { authorization: "Bearer test" },
        body: route.request().postData(),
      });
      expect(written.status).toBe(200);
      return route.abort();
    });
  };
  await open(page, owner, `/promotions/coupons/${WELCOME}`);
  await percent.fill("12");
  await loseAnswer(WELCOME);
  await save.click();
  await expect(page.getByText("The coupon could not be saved. Try again.")).toBeVisible();
  expect((await now()).application_method.value).toBe(12);
  await changeCoupon(WELCOME, { code: "WELCOME20" });
  await save.click();
  await expect(partly).toBeVisible();

  // Switch on anyway: the same.
  await open(page, owner, "/promotions/coupons/new");
  await page.getByRole("textbox", { name: "Code" }).fill("BIG45");
  await percent.fill("45");
  await page.getByRole("combobox", { name: "Status" }).selectOption("active");
  await save.click();
  await expect(page).toHaveURL(/failed=below/);
  const id = (await state()).promotions.find((p) => p.code === "BIG45")!.id;
  await page.reload(); // as the server has it: a draft, still with the offer
  await page.getByRole("textbox", { name: "Why (goes to the activity log)" }).fill("Launch day");
  await loseAnswer(`${id}/activate`);
  await page.getByRole("button", { name: "Switch on anyway" }).click();
  await expect(page.getByText("The coupon could not be saved. Try again.")).toBeVisible();
  expect((await now(id)).status).toBe("active");
  await changeCoupon(id, { code: "BIG46", application_method: { value: 20 } });
  await page.getByRole("button", { name: "Switch on anyway" }).click();
  await expect(partly).toBeVisible();
});

test("a taken code after the minimum was saved: both are said", async ({ page }) => {
  await open(page, owner, "/promotions/coupons/promo_01JG3Z8Q4W5E6R7T8Y9W0V0002");
  await page.getByRole("textbox", { name: "Minimum order (৳)" }).fill("3000");
  await page.getByRole("textbox", { name: "Code" }).fill("WELCOME10");
  await page.getByRole("button", { name: "Save coupon" }).click();
  await expect(
    page.getByText(/The coupon is saved, but not all of the change.*This code is taken/),
  ).toBeVisible();
});

test("Switch on anyway: not for a coupon someone else changed since", async ({ page }) => {
  await open(page, owner, "/promotions/coupons/new");
  await page.getByRole("textbox", { name: "Code" }).fill("BIG45");
  await page.getByRole("textbox", { name: "Percent off (1–90)" }).fill("45");
  await page.getByRole("combobox", { name: "Status" }).selectOption("active");
  await page.getByRole("button", { name: "Save coupon" }).click();
  await expect(page).toHaveURL(/\/promotions\/coupons\/promo_\w+\?failed=below/);
  await expect(page.getByText(/Not switched on/)).toBeVisible();
  const made = (await state()).promotions.find((p) => p.code === "BIG45")!;
  await changeCoupon(made.id, { application_method: { value: 80 } });
  await page.getByRole("textbox", { name: "Why (goes to the activity log)" }).fill("Launch day");
  await page.getByRole("button", { name: "Switch on anyway" }).click();
  await expect(page.getByText("Someone changed this coupon")).toBeVisible();
  expect((await state()).promotions.find((p) => p.id === made.id)!.status).toBe("draft");
  await page.getByRole("button", { name: "Load it again" }).click();
  await expect(page.getByRole("textbox", { name: "Percent off (1–90)" })).toHaveValue("80");
  await expect(page.getByText("Someone changed this coupon")).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`/promotions/coupons/${made.id}$`));
  await expect(page.getByText(/Not switched on/)).toHaveCount(0);
});

test("fits a phone: 390 wide, tables as cards, no sideways scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, owner);
  await expect(page.getByRole("list", { name: "Sale campaigns" })).toBeVisible();
  await noSideScroll(page);
  await shot(page, "promotions-390");
  await open(page, manager, "/promotions/campaigns/new");
  await page.getByRole("textbox", { name: "Name" }).fill("Phone sale");
  await page.getByRole("combobox", { name: "Brands" }).click();
  await page.getByRole("option", { name: "Acme Vision" }).click();
  await page.getByRole("textbox", { name: "Percent off (1–90)" }).fill("10");
  await expect(page.getByText("1 product on sale")).toBeVisible();
  await noSideScroll(page);
  await shot(page, "campaign-new-390");
  await open(page, owner, "/promotions/coupons/new");
  await noSideScroll(page);
  await shot(page, "coupon-new-390");
});
