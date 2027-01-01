import { expect, test, type Page } from "@playwright/test";

// Issue 2363: the product's advanced SEO card, on the fake API (e2e/fake-medusa.mjs, block
// "Search appearance").
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const id = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2P";
const seoPath = `/admin/products/${id}/seo`;
const productPath = `/admin/products/${id}`;
const editor = {
  role: "manager",
  permissions: ["catalogue.view", "catalogue.edit"],
  hidden_menu: [],
};
const contentSeo = {
  role: "content_seo",
  permissions: ["catalogue.view", "catalogue.edit_content", "content.publish"],
  hidden_menu: [],
};
const writer = {
  role: "writer",
  permissions: ["catalogue.view", "catalogue.edit_content"],
  hidden_menu: [],
};
const viewer = { role: "support", permissions: ["catalogue.view"], hidden_menu: [] };

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

async function fakePost(route: string, body: unknown = {}) {
  await fetch(`${fake}${route}`, { method: "POST", body: JSON.stringify(body) });
}

async function posted(path: string): Promise<unknown> {
  return (await fetch(`${fake}/fake/body?path=${path}`)).json();
}

async function metadata(): Promise<Record<string, unknown>> {
  const state = (await (await fetch(`${fake}/fake/state`)).json()) as {
    metadata: Record<string, unknown>;
  };
  return state.metadata;
}

async function writes(): Promise<string[]> {
  const log = (await (await fetch(`${fake}/log`)).json()) as string[];
  return log.filter((l) => l.startsWith("POST /admin/"));
}

async function open(page: Page, as: Record<string, unknown> = editor) {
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
}

const card = (page: Page) => page.getByRole("region", { name: "Advanced SEO" });
const save = (page: Page) => card(page).getByRole("button", { name: "Save", exact: true });
const indexSwitch = (page: Page) => card(page).getByRole("switch", { name: "Show in Google" });
const feedSwitch = (page: Page) =>
  card(page).getByRole("switch", { name: "List in Google Merchant Center and Meta" });

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (!dir) return;
  await card(page).scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("defaults: shown in Google, in the feeds, own canonical; Save only when changed", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page);
  await expect(indexSwitch(page)).toBeChecked();
  await expect(feedSwitch(page)).toBeChecked();
  await expect(card(page).getByRole("combobox", { name: "Canonical page" })).toHaveValue("");
  await expect(
    card(page).getByText("Not set: add it in “Model, warranty and key specs”."),
  ).toBeVisible();
  await expect(save(page)).toHaveCount(0);
  await shot(page, `seo-advanced-1440-${process.env.CLIENT ?? "default"}`);
  await feedSwitch(page).click();
  await expect(save(page)).toBeVisible();
  await feedSwitch(page).click();
  await expect(save(page)).toHaveCount(0);
});

test("the canonical page is checked as you type and found by product name", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page);
  const c = card(page);
  const canonical = c.getByRole("combobox", { name: "Canonical page" });
  await canonical.fill("/hidden-page");
  await expect(c.getByRole("alert")).toContainText("This page is hidden from Google");
  await canonical.fill("/old-page");
  await expect(c.getByRole("alert")).toContainText("redirects to a newer product");
  await canonical.fill("/no-such-page");
  await expect(c.getByRole("alert")).toContainText("does not exist on the shop");
  await canonical.fill("/acme-dome-4mp");
  await expect(c.getByText("This page can be the canonical.")).toBeVisible();
  await expect(c.getByRole("alert")).toHaveCount(0);
  // A category page is a page of the shop too.
  await canonical.fill("/cameras");
  await expect(c.getByText("This page can be the canonical.")).toBeVisible();
  await expect(c.getByRole("alert")).toHaveCount(0);

  // Type-ahead: the products that match the words typed.
  await canonical.fill("Zenit");
  await expect(c.locator("datalist option")).toHaveCount(2);
  await expect(c.locator('datalist option[value="/zenit-recorder-16"]')).toHaveText(
    "Zenit Recorder 16",
  );

  // A path in the wrong form is refused here and not sent.
  await canonical.fill("zenit-cable?x=1");
  await expect(c.getByText("A path on this shop such as")).toBeVisible();
  await save(page).click();
  await expect(canonical).toBeFocused();
  expect(await writes()).toEqual([]);

  await canonical.fill("/acme-dome-4mp");
  await save(page).click();
  await expect(c.getByRole("status")).toHaveText("Saved");
  expect(await posted(seoPath)).toEqual({ canonical_url: "/acme-dome-4mp" });
  // Each check waited for typing to stop: never one per letter.
  const log = (await (await fetch(`${fake}/log`)).json()) as string[];
  expect(log.filter((l) => l === "GET /admin/seo/canonical-check").length).toBeLessThanOrEqual(5);
});

test("GTIN: a wrong check digit is refused here; a right one is saved with the feed switch", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page);
  const c = card(page);
  const gtin = c.getByRole("textbox", { name: "GTIN (barcode)" });
  await gtin.fill("4006381333932");
  await expect(c.getByText("A GTIN of 8, 12, 13 or 14 digits")).toBeVisible();
  await save(page).click();
  await expect(gtin).toBeFocused();
  expect(await writes()).toEqual([]);
  await gtin.fill("4006-3813 33931");
  await expect(c.getByText("Check digit is right.")).toBeVisible();
  await feedSwitch(page).click();
  await save(page).click();
  await expect(c.getByRole("status")).toHaveText("Saved");
  expect(await posted(seoPath)).toEqual({ gtin: "4006-3813 33931", merchant_feed: false });
  // The field shows what the server stored, and nothing is left to save.
  await expect(gtin).toHaveValue("4006381333931");
  await expect(save(page)).toHaveCount(0);
  expect(await metadata()).toMatchObject({ gtin: "4006381333931", merchant_feed: false });
});

test("Hide from Google asks first, then saves on the product", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page);
  await indexSwitch(page).click();
  const dialog = page.getByRole("dialog", { name: "Hide this page from Google?" });
  await dialog.getByRole("button", { name: "Keep it in Google" }).click();
  await expect(indexSwitch(page)).toBeChecked();
  await expect(save(page)).toHaveCount(0);

  await indexSwitch(page).click();
  await dialog.getByRole("button", { name: "Hide from Google" }).click();
  await expect(indexSwitch(page)).not.toBeChecked();
  await save(page).click();
  await expect(card(page).getByRole("status")).toHaveText("Saved");
  expect(await posted(productPath)).toMatchObject({ metadata: { seo_noindex: true } });
  expect(await metadata()).toMatchObject({ seo_noindex: true });
  expect(await writes()).toEqual([`POST ${productPath}`]);

  // Showing it again needs no question.
  await indexSwitch(page).click();
  await expect(dialog).toHaveCount(0);
  await save(page).click();
  await expect(card(page).getByRole("status")).toHaveText("Saved");
  expect(await metadata()).toMatchObject({ seo_noindex: false });
});

test("Content & SEO may hide a page; a Writer edits the rest but not Show in Google", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page, contentSeo);
  await expect(indexSwitch(page)).toBeEnabled();
  await indexSwitch(page).click();
  await page.getByRole("dialog").getByRole("button", { name: "Hide from Google" }).click();
  await save(page).click();
  await expect(card(page).getByRole("status")).toHaveText("Saved");
  expect(await metadata()).toMatchObject({ seo_noindex: true });

  await fetch(`${fake}/log/reset`, { method: "POST" });
  await open(page, writer);
  await expect(indexSwitch(page)).toBeDisabled();
  await expect(card(page).getByText("Your role cannot change this.")).toBeVisible();
  await feedSwitch(page).click();
  await save(page).click();
  await expect(card(page).getByRole("status")).toHaveText("Saved");
  expect(await posted(seoPath)).toEqual({ merchant_feed: false });
});

test("a read-only role sees the settings but cannot change them", async ({ page }) => {
  await fakePost("/fake/seo", { canonical_url: "/acme-dome-4mp", gtin: "4006381333931" });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page, viewer);
  const c = card(page);
  await expect(c.getByRole("combobox", { name: "Canonical page" })).toHaveValue("/acme-dome-4mp");
  await expect(c.getByRole("combobox", { name: "Canonical page" })).toBeDisabled();
  await expect(c.getByRole("textbox", { name: "GTIN (barcode)" })).toBeDisabled();
  await expect(indexSwitch(page)).toBeDisabled();
  await expect(feedSwitch(page)).toBeDisabled();
  await expect(c.getByRole("button")).toHaveCount(0);
});

test("a link to another site is refused by the server and the input stays", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page);
  const c = card(page);
  const canonical = c.getByRole("combobox", { name: "Canonical page" });
  await canonical.fill("https://elsewhere.example/page");
  await save(page).click();
  await expect(c.getByText("Something went wrong")).toBeVisible();
  await expect(canonical).toHaveValue("https://elsewhere.example/page");
});

test("changed meanwhile: the save is refused and what was typed stays", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page);
  const gtin = card(page).getByRole("textbox", { name: "GTIN (barcode)" });
  await gtin.fill("4006381333931");
  await fakePost("/fake/product/touch");
  await save(page).click();
  await expect(card(page).getByText("Changed meanwhile, check and save again")).toBeVisible();
  await expect(gtin).toHaveValue("4006381333931");
  expect(await writes()).toEqual([]);
});

test("phone width: the card fits without sideways scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await card(page).getByRole("textbox", { name: "GTIN (barcode)" }).fill("4006381333931");
  await expect(save(page)).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await shot(page, `seo-advanced-390-${process.env.CLIENT ?? "default"}`);
});

test("typing while a save runs is kept", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page);
  const c = card(page);
  const canonical = c.getByRole("combobox", { name: "Canonical page" });
  await fakePost("/fake/slow", { ms: 1500 });
  await canonical.fill("/acme-dome-4mp");
  await save(page).click();
  // While saving, the button's text is hidden behind a spinner.
  const button = c.locator("button[type=submit]");
  await expect(button).toHaveAttribute("aria-busy", "true");
  await canonical.fill("/zenit-cable");
  await expect(button).not.toHaveAttribute("aria-busy", "true");
  expect(await posted(seoPath)).toEqual({ canonical_url: "/acme-dome-4mp" });
  await expect(canonical).toHaveValue("/zenit-cable");
  await expect(save(page)).toBeVisible();
});
