import { expect, test, type Page } from "@playwright/test";

// Issue 394: Catalogue → Brands, the list and one brand, on the fake API (e2e/fake-brands.mjs).
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const shots = process.env.SHOTS_DIR;

const ACME = "brand_01JG3Z8Q4W5E6R7T8Y9W0V1B01";
const CLEAR = "brand_01JG3Z8Q4W5E6R7T8Y9W0V1B03";
const MANAGER = ["catalogue.view", "catalogue.edit"];
const CONTENT = ["catalogue.view", "catalogue.edit_content", "content.publish"];
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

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

const sent = async (path: string) =>
  (await (await fetch(`${fake}/fake/body?path=${encodeURIComponent(path)}`)).json()) as Record<
    string,
    unknown
  > | null;
const touch = (change: object) =>
  fetch(`${fake}/fake/brand-touch`, { method: "POST", body: JSON.stringify(change) });

async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
}

const rows = (page: Page) => page.locator("tbody tr");
const card = (page: Page, title: string) =>
  page
    .locator("section")
    .filter({ has: page.getByRole("heading", { level: 2, name: title, exact: true }) });
const save = (page: Page, title: string) => card(page, title).getByRole("button", { name: "Save" });
const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test.beforeEach(async ({ page }) => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
  await page.setViewportSize({ width: 1440, height: 1000 });
});

test("list: brands in order, 50 a page, search kept in the address", async ({ page }) => {
  await as(page, MANAGER);
  await page.goto("/catalogue");
  await page.getByRole("link", { name: "Brands", exact: true }).click();
  await expect(page).toHaveURL(/\/catalogue\/brands$/);
  await expect(page.getByRole("heading", { level: 1, name: "Brands" })).toBeVisible();
  await expect(page.getByText(/^60 brands ·/)).toBeVisible();
  await expect(rows(page)).toHaveCount(50);
  await expect(rows(page).first()).toContainText("Acme Vision");
  await expect(rows(page).first()).toContainText("/brand/acme-vision");
  await expect(rows(page).nth(2)).toContainText("Hidden");
  await expect(
    rows(page)
      .first()
      .getByRole("link", { name: /Products: Acme/ }),
  ).toHaveAttribute("href", `/catalogue?brand=${ACME}`);
  await shot(page, "brands-list-1440");

  await page.getByRole("link", { name: "Next page" }).click();
  await expect(page.getByText("51–60 of 60")).toBeVisible();
  await page.getByRole("searchbox", { name: "Search" }).fill("bolt");
  await expect(rows(page)).toHaveCount(1);
  await expect(page).toHaveURL(/\/catalogue\/brands\?q=bolt$/);
  await page.reload();
  await expect(rows(page)).toHaveCount(1);
  await expect(page.getByRole("searchbox", { name: "Search" })).toHaveValue("bolt");
  await page.getByRole("searchbox", { name: "Search" }).fill("nothing like it");
  await expect(page.getByText("No brands match")).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(rows(page)).toHaveCount(50);
});

test("add: the address follows the name, a taken name is said at the field", async ({ page }) => {
  await as(page, MANAGER);
  await page.goto("/catalogue/brands");
  await page.getByRole("link", { name: "Add brand" }).click();
  const name = page.getByLabel("Name", { exact: true });
  await name.fill("Acme Vision");
  await expect(page.getByLabel("Web address")).toHaveValue("acme-vision");
  await page.getByRole("button", { name: "Add brand" }).click();
  await expect(page.getByText(/Another brand already has this name/)).toBeVisible();
  await expect(name).toBeFocused();
  await name.fill("Delta Optics");
  await expect(page.getByText(/Another brand already has this name/)).toHaveCount(0);
  await page.getByRole("button", { name: "Add brand" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Delta Optics" })).toBeVisible();
  // No product yet: there is no page to open.
  await expect(page.getByText("so its page is not on the shop")).toBeVisible();
  await expect(page.getByRole("link", { name: "View on the shop" })).toHaveCount(0);
  expect(await sent("/admin/brands")).toEqual({
    name: "Delta Optics",
    handle: "delta-optics",
    logo_url: null,
    website: null,
    rank: 0,
    is_active: true,
  });
});

test("edit: a web address another brand has is said at the address", async ({ page }) => {
  await as(page, MANAGER);
  await page.goto(`/catalogue/brands/${ACME}`);
  const brand = card(page, "Brand");
  const address = brand.getByLabel("Web address");
  await address.fill("bolt-networks");
  await save(page, "Brand").click();
  await expect(brand.getByText("Another brand already has this web address.")).toBeVisible();
  await expect(address).toBeFocused();
  await expect(address).toHaveAttribute("aria-invalid", "true");
  await expect(brand.getByLabel("Name", { exact: true })).not.toHaveAttribute("aria-invalid");

  // A taken name is still said at the name.
  await address.fill("acme-vision");
  await brand.getByLabel("Name", { exact: true }).fill("Clearview");
  await save(page, "Brand").click();
  await expect(brand.getByText(/already has this name or web address/)).toBeVisible();
  await expect(brand.getByLabel("Name", { exact: true })).toBeFocused();
});

test("list: a page past the end opens the last one", async ({ page }) => {
  await as(page, MANAGER);
  await page.goto("/catalogue/brands?page=99");
  await expect(page.getByText("51–60 of 60")).toBeVisible();
  await expect(page).toHaveURL(/\/catalogue\/brands\?page=2$/);
  await page.goto("/catalogue/brands?q=bolt&page=3");
  await expect(rows(page)).toHaveCount(1);
  await expect(page).toHaveURL(/\/catalogue\/brands\?q=bolt$/);
});

test("Load again that fails says so, and keeps what was typed", async ({ page }) => {
  await as(page, MANAGER);
  await page.goto(`/catalogue/brands/${ACME}`);
  const intro = card(page, "Intro");
  await intro.getByLabel("Intro (English)").fill("Mine");
  await touch({ rank: 7 });
  await save(page, "Intro").click();
  await fetch(`${fake}/fake/answer`, {
    method: "POST",
    body: JSON.stringify({ method: "GET", path: `/admin/brands/${ACME}`, status: 503, body: {} }),
  });
  await intro.getByRole("button", { name: "Load again" }).click();
  await expect(intro.getByText("The shop's server does not answer")).toBeVisible();
  await expect(intro.getByLabel("Intro (English)")).toHaveValue("Mine");
  await intro.getByRole("button", { name: "Load again" }).click();
  await expect(card(page, "Brand").getByLabel("Order")).toHaveValue("7");
  await expect(page.getByText("The shop's server does not answer")).toHaveCount(0);
});

test("edit: only changed keys go, a new address is explained, then the next save works", async ({
  page,
}) => {
  await as(page, MANAGER);
  await page.goto(`/catalogue/brands/${ACME}`);
  const brand = card(page, "Brand");
  await expect(brand.getByRole("button", { name: "Save" })).toHaveCount(0);
  await shot(page, "brand-1440");

  await brand.getByLabel("Web address").fill("Acme!");
  await save(page, "Brand").click();
  await expect(brand.getByText(/Use small letters/)).toBeVisible();
  await expect(brand.getByLabel("Web address")).toBeFocused();
  expect(await sent(`/admin/brands/${ACME}`)).toBeNull();

  await brand.getByLabel("Web address").fill("acme");
  await expect(
    brand.getByText(/When you save, \/brand\/acme-vision leads to \/brand\/acme/),
  ).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles({
    name: "logo.png",
    mimeType: "image/png",
    buffer: PNG,
  });
  await expect(brand.getByText("Uploaded. Save to use it.")).toBeVisible();
  await shot(page, "brand-address-change-1440");
  await save(page, "Brand").click();
  await expect(brand.getByText("Saved", { exact: true })).toBeVisible();
  const first = await sent(`/admin/brands/${ACME}`);
  expect(first).toEqual({
    handle: "acme",
    logo_url: expect.stringContaining("upload-1"),
    expected_updated_at: expect.any(String),
  });

  // Another card, right after: it starts from the version the last save gave.
  await card(page, "Intro").getByLabel("Intro (বাংলা)").fill("নতুন লেখা");
  await save(page, "Intro").click();
  await expect(card(page, "Intro").getByText("Saved", { exact: true })).toBeVisible();
  const text = await sent(`/admin/brands/${ACME}/content`);
  expect(text).toMatchObject({
    description: { en: "Cameras for shops and homes.", bn: "নতুন লেখা" },
  });
  expect(text?.expected_updated_at).not.toBe(first?.expected_updated_at);
});

test("texts: each card saves its own, a wrong one is said at its field", async ({ page }) => {
  await as(page, MANAGER);
  await page.goto(`/catalogue/brands/${ACME}`);
  const faqs = card(page, "Questions and answers");
  await faqs.getByRole("button", { name: "Add a question" }).click();
  const second = faqs.getByRole("group", { name: "Question 2" });
  await expect(second.getByLabel("Question (English)")).toBeFocused();
  await page.keyboard.type("Do you deliver?");
  await save(page, "Questions and answers").click();
  await expect(faqs.getByText(/Write both, or leave both empty/)).toBeVisible();
  await second.getByLabel("Answer (English)").fill("Yes, in all districts.");
  await save(page, "Questions and answers").click();
  await expect(faqs.getByText("Saved", { exact: true })).toBeVisible();
  const body = await sent(`/admin/brands/${ACME}/content`);
  expect(Object.keys(body ?? {}).sort()).toEqual(["expected_updated_at", "faqs"]);
  expect(body?.faqs).toHaveLength(2);

  // Recommended products: this brand's only, by name, kept as their addresses.
  const best = card(page, "Recommended products");
  await expect(best.getByText("Acme Dome 4MP").first()).toBeVisible();
  const find = best.getByRole("combobox");
  await find.fill("bullet");
  await page.keyboard.press("Enter");
  // The list stays open for more picks, over the Save.
  await page.keyboard.press("Escape");
  await save(page, "Recommended products").click();
  await expect(best.getByText("Saved", { exact: true })).toBeVisible();
  expect(await sent(`/admin/brands/${ACME}/content`)).toMatchObject({
    best_sellers: ["acme-dome-4mp", "acme-bullet"],
  });
});

test("two people: an old page saves nothing, and Load again brings their change", async ({
  page,
}) => {
  await as(page, MANAGER);
  await page.goto(`/catalogue/brands/${ACME}`);
  const seo = card(page, "Search appearance (SEO)");
  await seo.getByLabel("Search title (English)").fill("Mine");
  await touch({ rank: 7, content: { seo_title: "Theirs" } });
  await save(page, "Search appearance (SEO)").click();
  await expect(seo.getByText("Someone else changed this brand meanwhile")).toBeVisible();
  await expect(seo.getByLabel("Search title (English)")).toHaveValue("Mine");
  await shot(page, "brand-conflict-1440");
  // The other form of the page is as old: it is refused too.
  await card(page, "Brand").getByLabel("Order").fill("3");
  await save(page, "Brand").click();
  await expect(card(page, "Brand").getByText("Someone else changed this brand")).toBeVisible();

  await seo.getByRole("button", { name: "Load again" }).click();
  await expect(seo.getByLabel("Search title (English)")).toHaveValue("Theirs");
  await expect(card(page, "Brand").getByLabel("Order")).toHaveValue("7");
  await seo.getByLabel("Search title (English)").fill("Mine, after theirs");
  await save(page, "Search appearance (SEO)").click();
  await expect(seo.getByText("Saved", { exact: true })).toBeVisible();
});

test("delete: not while products have it; else after a question, and the list says so", async ({
  page,
}) => {
  await as(page, MANAGER);
  await page.goto(`/catalogue/brands/${ACME}`);
  await expect(page.getByText(/2 products still have this brand/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Delete brand" })).toHaveCount(0);

  await page.goto(`/catalogue/brands/${CLEAR}`);
  await page.getByRole("button", { name: "Delete brand" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("/brand/clearview");
  await expect(dialog).toContainText("nothing leads them to another page");
  await shot(page, "brand-delete-1440");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Delete brand" }).click();
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page).toHaveURL(/\/catalogue\/brands$/);
  await expect(page.getByText("Clearview is deleted.")).toBeVisible();
  await expect(page.getByText(/^59 brands ·/)).toBeVisible();

  await page.goto(`/catalogue/brands/${CLEAR}`);
  await expect(page.getByText("Brand not found")).toBeVisible();
});

test("roles: a writer's publisher edits texts only, a viewer nothing", async ({ page }) => {
  await as(page, CONTENT);
  await page.goto(`/catalogue/brands/${ACME}`);
  await expect(page.getByText(/can change the texts of this brand's page/)).toBeVisible();
  await expect(card(page, "Brand").getByLabel("Name", { exact: true })).toBeDisabled();
  await expect(page.getByRole("heading", { name: "Delete this brand" })).toHaveCount(0);
  await card(page, "Intro").getByLabel("Intro (English)").fill("New words.");
  await save(page, "Intro").click();
  await expect(card(page, "Intro").getByText("Saved", { exact: true })).toBeVisible();
  await shot(page, "brand-content-role-1440");
  await page.goto("/catalogue/brands/new");
  await expect(page.getByText("Your role does not allow this")).toBeVisible();

  await as(page, ["catalogue.view"]);
  await page.goto("/catalogue/brands");
  await expect(rows(page)).toHaveCount(50);
  await expect(page.getByRole("link", { name: "Add brand" })).toHaveCount(0);
  await rows(page).first().getByRole("link", { name: "Acme Vision", exact: true }).click();
  await expect(page.getByText(/can see this brand but not change it/)).toBeVisible();
  await expect(card(page, "Intro").getByLabel("Intro (English)")).toBeDisabled();

  await as(page, ["orders.view"]);
  await page.goto("/catalogue/brands");
  await expect(page.getByText("Your role does not allow this")).toBeVisible();
});

test("another save still running: no Load again, the text stays and Save works", async ({
  page,
}) => {
  await as(page, MANAGER);
  await page.goto(`/catalogue/brands/${ACME}`);
  const seo = card(page, "Search appearance (SEO)");
  const title = seo.getByLabel("Search title (English)");
  await title.fill("Typed");
  await fetch(`${fake}/fake/answer`, {
    method: "POST",
    // The API's own answer when the brand's lock is taken: a 409 without a code.
    body: JSON.stringify({
      method: "POST",
      path: `/admin/brands/${ACME}/content`,
      status: 409,
      body: { type: "conflict", message: "Another save of this brand is still running." },
    }),
  });
  await save(page, "Search appearance (SEO)").click();
  await expect(seo.getByText("Another save is still running.")).toBeVisible();
  await expect(seo.getByRole("button", { name: "Load again" })).toHaveCount(0);
  await expect(title).toHaveValue("Typed");
  await save(page, "Search appearance (SEO)").click();
  await expect(seo.getByText("Saved", { exact: true })).toBeVisible();
});
test("leaving with changes asks first; the server's silence loses nothing", async ({ page }) => {
  await as(page, MANAGER);
  await page.goto(`/catalogue/brands/${ACME}`);
  const order = card(page, "Brand").getByLabel("Order");
  await order.fill("9");
  await fetch(`${fake}/fake/answer`, {
    method: "POST",
    body: JSON.stringify({ method: "POST", path: `/admin/brands/${ACME}`, status: 503, body: {} }),
  });
  await save(page, "Brand").click();
  await expect(page.getByText("The shop's server does not answer")).toBeVisible();
  await expect(order).toHaveValue("9");
  page.once("dialog", (d) => void d.dismiss());
  await page.getByRole("link", { name: "Back to brands" }).click();
  await expect(page).toHaveURL(new RegExp(ACME));
  await save(page, "Brand").click();
  await expect(card(page, "Brand").getByText("Saved", { exact: true })).toBeVisible();
});

for (const [name, width, height] of [
  ["1280", 1280, 900],
  ["tablet", 820, 1180],
  ["phone", 390, 844],
] as const) {
  test(`fits at ${name} width`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await as(page, MANAGER);
    await page.goto("/catalogue/brands");
    await expect(page.getByText("Acme Vision").filter({ visible: true }).first()).toBeVisible();
    expect(await fits(page)).toBe(true);
    await shot(page, `brands-list-${name}`);
    await page.goto(`/catalogue/brands/${ACME}`);
    await expect(card(page, "Brand")).toBeVisible();
    expect(await fits(page)).toBe(true);
    await shot(page, `brand-${name}`);
  });
}
