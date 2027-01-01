import { expect, test, type Page } from "@playwright/test";

// Issue 2313: the product screen's basics, on the fake API (e2e/fake-medusa.mjs).
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const id = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2P";
const path = `/admin/products/${id}`;
const editor = {
  role: "manager",
  permissions: ["catalogue.view", "catalogue.edit"],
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

async function fakePost(route: string, body: unknown) {
  await fetch(`${fake}${route}`, { method: "POST", body: JSON.stringify(body) });
}

/** The version a save carries (#2325): the product's `updated_at` from the last read or save. */
const version = (at: unknown = expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/)) => ({
  expected_updated_at: at,
});

async function posted(): Promise<unknown> {
  return (await fetch(`${fake}/fake/body?path=${path}`)).json();
}

async function writes(): Promise<string[]> {
  const log = (await (await fetch(`${fake}/log`)).json()) as string[];
  return log.filter((l) => l.startsWith("POST /admin/"));
}

async function open(page: Page, as: Record<string, unknown> = editor, target = id) {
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
  await page.goto(`/catalogue/products/${target}`);
}

const card = (page: Page, name: string) => page.getByRole("region", { name });
/** The line under the title: the status pill and the SKUs. */
const meta = (page: Page) => page.locator("main header h1 + p");

/** Picks an option of a card's type-ahead picker. */
async function choose(page: Page, cardName: string, typed: string, option: string) {
  const box = card(page, cardName).getByRole("combobox");
  await box.click();
  await box.fill(typed);
  await page
    .getByRole("listbox", { name: cardName === "Brand" ? "Search brands" : "Search categories" })
    .getByRole("option", { name: option })
    .click();
}

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("shows photo, name, SKU, status, brand and category, with Preview and the old admin", async ({
  page,
}) => {
  await open(page);
  await expect(page.getByRole("heading", { level: 1, name: "Dome Camera 4MP" })).toBeVisible();
  await expect(meta(page)).toHaveText(/^Draft\s*SKU: DC-4MP-01/);
  await expect(card(page, "Photos").getByRole("img", { name: /^Photo 1 of \d$/ })).toBeVisible();
  await expect(card(page, "Status").getByRole("radio", { name: "Draft" })).toBeChecked();
  await expect(card(page, "Brand").getByRole("combobox")).toHaveValue("Acme Vision");
  await expect(
    card(page, "Categories").getByRole("button", { name: "Remove Security › Cameras › Dome" }),
  ).toBeVisible();
  // Nothing changed yet: no card shows a Save.
  await expect(page.getByRole("button", { name: "Save" })).toHaveCount(0);
  // A draft has no live page: no Preview.
  await expect(page.getByRole("link", { name: /^Preview/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open in the old admin" })).toHaveAttribute(
    "href",
    new RegExp(`^https://admin\\.[a-z0-9.-]+/app/products/${id}$`),
  );
  await expect(page.getByRole("link", { name: "Catalogue" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await shot(page, "product-1440");
  await page.setViewportSize({ width: 1280, height: 900 });
  await shot(page, "product-1280");
  await page.setViewportSize({ width: 768, height: 1024 });
  await shot(page, "product-tablet-768");
});

test("name and description save with one Save; an empty name is refused next to it", async ({
  page,
}) => {
  await open(page);
  const basics = card(page, "Basics");
  await basics.getByLabel("Name").fill("  ");
  await basics.getByRole("button", { name: "Save" }).click();
  await expect(basics.getByText("Enter a name.")).toBeVisible();
  // Focus goes to the field refused.
  await expect(basics.getByLabel("Name")).toBeFocused();
  await expect(basics.getByLabel("Name")).toHaveAttribute("aria-invalid", "true");
  expect(await writes()).toEqual([]);

  await basics.getByLabel("Name").fill("Dome Camera 4MP Pro");
  await basics.getByLabel("Description").fill("New text.");
  await basics.getByRole("button", { name: "Save" }).click();
  await expect(basics.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect(await posted()).toEqual({
    title: "Dome Camera 4MP Pro",
    description: "New text.",
    // The version of the first read.
    additional_data: version("2026-12-30T10:00:00.000Z"),
  });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dome Camera 4MP Pro");

  // The address: the old one will lead to the new one; the next save sends only it.
  await basics.getByLabel("Page address").fill("dome-camera-4mp-pro");
  await expect(
    basics.getByText("The old address /dome-camera-4mp will lead to the new one."),
  ).toBeVisible();
  await basics.getByRole("button", { name: "Save" }).click();
  await expect(basics.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect(await posted()).toEqual({
    handle: "dome-camera-4mp-pro",
    // The version the first save answered with, not the first read's.
    additional_data: version("2026-12-30T10:01:00.000Z"),
  });
});

test("a name over the shared limit is refused", async ({ page }) => {
  await open(page);
  const basics = card(page, "Basics");
  await basics.getByLabel("Name").fill("x".repeat(201));
  await basics.getByRole("button", { name: "Save" }).click();
  await expect(basics.getByText("Too long: at most 200 characters.")).toBeVisible();
  expect(await writes()).toEqual([]);
});

test("publishing with something missing asks first and names it", async ({ page }) => {
  await fakePost("/fake/gaps", { no_price: true, stock_not_counted: true });
  await open(page);
  const status = card(page, "Status");
  await expect(
    status.getByText("Hidden from the shop; texts, stock and history stay."),
  ).toBeVisible();
  await status.getByRole("radio", { name: "Published" }).check();
  await expect(status.getByText("Customers can see and buy it.")).toBeVisible();
  await status.getByRole("button", { name: "Save" }).click();
  const dialog = page.getByRole("dialog", { name: "Publish with something missing?" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("listitem")).toHaveText([
    "No price",
    "Stock not counted (Managed inventory is off)",
  ]);
  await shot(page, "product-publish-confirm");
  await dialog.getByRole("button", { name: "Go back" }).click();
  await expect(dialog).toBeHidden();
  expect(await writes()).toEqual([]);

  await status.getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: "Publish anyway" }).click();
  await expect(status.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect(await posted()).toEqual({ status: "published", additional_data: version() });
  await expect(meta(page)).toHaveText(/^Published\s*SKU: DC-4MP-01/);
  // Published: Preview opens the live page in a new tab.
  const preview = page.getByRole("link", { name: "Preview (opens in a new tab)" });
  await expect(preview).toHaveAttribute("href", /^https:\/\/[a-z0-9.-]+\/dome-camera-4mp$/);
  await expect(preview).toHaveAttribute("target", "_blank");
});

test("publishing when the product's row is not found still asks", async ({ page }) => {
  await fakePost("/fake/gaps", { no_row: true });
  await open(page);
  const status = card(page, "Status");
  await status.getByRole("radio", { name: "Published" }).check();
  await status.getByRole("button", { name: "Save" }).click();
  const dialog = page.getByRole("dialog", { name: "Publish with something missing?" });
  await expect(dialog.getByText(/^Could not check what is missing/)).toBeVisible();
  await dialog.getByRole("button", { name: "Go back" }).click();
  expect(await writes()).toEqual([]);
});

test("a long address is searched by its first 100 characters", async ({ page }) => {
  await open(page);
  const basics = card(page, "Basics");
  await basics.getByLabel("Page address").fill("a".repeat(150));
  await basics.getByRole("button", { name: "Save" }).click();
  await expect(basics.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  const status = card(page, "Status");
  await status.getByRole("radio", { name: "Published" }).check();
  await status.getByRole("button", { name: "Save" }).click();
  await expect(status.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect(await posted()).toEqual({ status: "published", additional_data: version() });
});

test("two cards saved back to back are not changed meanwhile", async ({ page }) => {
  await open(page);
  const basics = card(page, "Basics");
  const brand = card(page, "Brand");
  await basics.getByLabel("Name").fill("Dome Camera 4MP v2");
  await choose(page, "Brand", "clear", "Clearview");
  // The second Save is clicked while the first one's write is still on its way.
  await fakePost("/fake/slow", { ms: 800 });
  await basics.getByRole("button", { name: "Save" }).click();
  await brand.getByRole("button", { name: "Save" }).click();
  await expect(basics.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  await expect(brand.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  await expect(page.getByText("Someone else changed this meanwhile")).toHaveCount(0);
  const state = (await (await fetch(`${fake}/fake/state`)).json()) as {
    title: string;
    brand: { name: string };
  };
  expect([state.title, state.brand.name]).toEqual(["Dome Camera 4MP v2", "Clearview"]);
});

test("a status Medusa has besides these two counts as Draft", async ({ page }) => {
  await fakePost("/fake/answer", {
    method: "GET",
    path,
    status: 200,
    body: {
      product: {
        id,
        title: "Proposed one",
        handle: "proposed-one",
        status: "proposed",
        description: null,
        thumbnail: null,
        updated_at: "2026-12-30T10:00:00.000Z",
      },
    },
  });
  await open(page);
  await expect(meta(page)).toHaveText(/^Draft\s*SKU: No SKU yet/);
  await expect(card(page, "Status").getByRole("radio", { name: "Draft" })).toBeChecked();
});

test("publishing with nothing missing saves at once; draft never asks", async ({ page }) => {
  await open(page);
  const status = card(page, "Status");
  await status.getByRole("radio", { name: "Published" }).check();
  await status.getByRole("button", { name: "Save" }).click();
  await expect(status.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect(await posted()).toEqual({ status: "published", additional_data: version() });
  await status.getByRole("radio", { name: "Draft" }).check();
  await status.getByRole("button", { name: "Save" }).click();
  await expect(status.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect(await posted()).toEqual({ status: "draft", additional_data: version() });
});

test("brand: search, pick, and no brand", async ({ page }) => {
  await open(page);
  const brand = card(page, "Brand");
  await brand.getByRole("combobox").click();
  await brand.getByRole("combobox").fill("bolt");
  const list = page.getByRole("listbox", { name: "Search brands" });
  await expect(list.getByRole("option", { name: "Clearview" })).toHaveCount(0);
  await list.getByRole("option", { name: "Bolt Networks" }).click();
  await expect(brand.getByRole("combobox")).toHaveValue("Bolt Networks");
  await expect(brand.getByTestId("unsaved-dot")).toBeVisible();
  await shot(page, "product-brand-picked");
  await brand.getByRole("button", { name: "Save" }).click();
  await expect(brand.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect(await posted()).toEqual({
    additional_data: { brand_id: "brand_01JG3Z8Q4W5E6R7T8Y9W0V1B02", ...version() },
  });
  await brand.getByRole("combobox").fill("zzz");
  await expect(brand.getByText("No brand matches.").first()).toBeVisible();
  await brand.getByRole("combobox").press("Escape");
  await brand.getByRole("button", { name: "Clear" }).click();
  await expect(brand.getByRole("combobox")).toHaveValue("");
  // Clearing opens the list to pick another; Esc closes it.
  await brand.getByRole("combobox").press("Escape");
  await brand.getByRole("button", { name: "Save" }).click();
  await expect(brand.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect(await posted()).toEqual({ additional_data: { brand_id: null, ...version() } });
});

test("categories: a searchable tree, several allowed", async ({ page }) => {
  await open(page);
  const cats = card(page, "Categories");
  await cats.getByRole("combobox").fill("netw");
  // The best match comes first, its letters marked.
  const list = page.getByRole("listbox", { name: "Search categories" });
  await expect(list.getByRole("option").first()).toHaveText("Networking");
  await list.getByRole("option", { name: "Networking" }).click();
  await expect(cats.getByRole("button", { name: /^Remove / })).toHaveCount(2);
  await expect(cats.getByRole("button", { name: "Remove Networking" })).toBeVisible();
  // The list stays open for more picks; Esc closes it.
  await cats.getByRole("combobox").press("Escape");
  await shot(page, "product-categories-picked");
  await cats.getByRole("button", { name: "Save" }).click();
  await expect(cats.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect(await posted()).toEqual({
    categories: [
      { id: "pcat_01JG3Z8Q4W5E6R7T8Y9W0V1C03" },
      { id: "pcat_01JG3Z8Q4W5E6R7T8Y9W0V1C04" },
    ],
    additional_data: version(),
  });
});

test("a category set by a colleague is not removed by a save that has not seen it (issue 2450)", async ({
  page,
}) => {
  await open(page);
  // It lands between another card's write and its read of the product.
  let written = false;
  await page.route(
    (url) => url.pathname.endsWith(`${path}/seo`),
    (route) => {
      written = true;
      return route.continue();
    },
  );
  await page.route(
    (url) => url.pathname.endsWith(path),
    async (route) => {
      if (written) {
        written = false;
        const answer = await fetch(`${fake}${path}`, {
          method: "POST",
          headers: { authorization: `Bearer ${token({})}` },
          body: JSON.stringify({
            categories: [
              { id: "pcat_01JG3Z8Q4W5E6R7T8Y9W0V1C03" },
              { id: "pcat_01JG3Z8Q4W5E6R7T8Y9W0V1C02" },
            ],
          }),
        });
        expect(answer.status).toBe(200);
      }
      await route.continue();
    },
  );
  const seo = card(page, "Search appearance (SEO)");
  await seo.getByLabel("Search title (English)").fill("New title");
  await seo.getByRole("button", { name: "Save" }).click();
  await expect(seo.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();

  const cats = card(page, "Categories");
  await cats.getByRole("combobox").fill("netw");
  const list = page.getByRole("listbox", { name: "Search categories" });
  await list.getByRole("option", { name: "Networking" }).click();
  await cats.getByRole("combobox").press("Escape");
  await cats.getByRole("button", { name: "Save" }).click();
  await expect(cats.getByText("Someone else changed this meanwhile")).toBeVisible();
  await cats.getByRole("button", { name: "Load again" }).click();
  await expect(
    cats.getByRole("button", { name: "Remove Security › Cameras", exact: true }),
  ).toBeVisible();
});

test("without the rights: read-only and no Save buttons", async ({ page }) => {
  await open(page, viewer);
  await expect(page.getByText("Your role can see this product but not change it.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save" })).toHaveCount(0);
  await expect(card(page, "Basics").getByLabel("Name")).toBeDisabled();
  await expect(card(page, "Brand").getByText("Acme Vision")).toBeVisible();
  await expect(card(page, "Categories").getByText("Dome")).toBeVisible();
  await expect(card(page, "Brand").getByRole("combobox")).toHaveCount(0);
  await shot(page, "product-read-only");
});

test("a content role saves texts only: the address, status, brand and categories stay read-only", async ({
  page,
}) => {
  await open(page, writer);
  const basics = card(page, "Basics");
  await expect(basics.getByLabel("Page address")).toBeDisabled();
  await expect(card(page, "Status").getByRole("radio", { name: "Published" })).toBeDisabled();
  await expect(card(page, "Brand").getByRole("combobox")).toHaveCount(0);
  await basics.getByLabel("Name").fill("Dome Camera");
  await basics.getByRole("button", { name: "Save" }).click();
  await expect(basics.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  // The version is no more than text to the route table (productUpdate).
  expect(await posted()).toEqual({ title: "Dome Camera", additional_data: version() });
});

test("changed meanwhile: nothing is written, Load again shows the other change", async ({
  page,
}) => {
  await open(page);
  const basics = card(page, "Basics");
  await basics.getByLabel("Description").fill("Mine.");
  await fakePost("/fake/product/touch", {});
  await basics.getByRole("button", { name: "Save" }).click();
  await expect(basics.getByText("Someone else changed this meanwhile")).toBeVisible();
  expect(await writes()).toEqual([]);
  await shot(page, "product-changed-meanwhile");
  await basics.getByRole("button", { name: "Load again" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dome Camera 4MP (changed)");
  await expect(card(page, "Basics").getByLabel("Name")).toHaveValue("Dome Camera 4MP (changed)");
});

test("the API refuses a save made from an older version: nothing is written", async ({ page }) => {
  await open(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dome Camera 4MP");
  // The browser's own check reads the old version; the API has the new one.
  await fakePost("/fake/answer", {
    method: "GET",
    path,
    status: 200,
    body: { product: { id, updated_at: "2026-12-30T10:00:00.000Z" } },
  });
  await fakePost("/fake/product/touch", {});
  const basics = card(page, "Basics");
  await basics.getByLabel("Name").fill("Mine");
  await basics.getByRole("button", { name: "Save" }).click();
  await expect(basics.getByText("Someone else changed this meanwhile")).toBeVisible();
  const res = await fetch(`${fake}/fake/state`);
  expect(((await res.json()) as { title: string }).title).toBe("Dome Camera 4MP (changed)");
});

test("a 409 from the API is the same state", async ({ page }) => {
  await open(page);
  await fakePost("/fake/answer", { method: "POST", path, status: 409, body: { message: "x" } });
  const brand = card(page, "Brand");
  await choose(page, "Brand", "clear", "Clearview");
  await brand.getByRole("button", { name: "Save" }).click();
  await expect(brand.getByText("Someone else changed this meanwhile")).toBeVisible();
});

test("an API error keeps the input and says so", async ({ page }) => {
  await open(page);
  await fakePost("/fake/answer", { method: "POST", path, status: 503, body: { message: "down" } });
  const basics = card(page, "Basics");
  await basics.getByLabel("Name").fill("Kept name");
  await basics.getByRole("button", { name: "Save" }).click();
  await expect(basics.getByText("The shop's server does not answer")).toBeVisible();
  await expect(basics.getByLabel("Name")).toHaveValue("Kept name");
  await shot(page, "product-api-error");
  await basics.getByRole("button", { name: "Save" }).click();
  await expect(basics.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
});

test("loading first, then the product", async ({ page }) => {
  await fakePost("/fake/answer", {
    method: "GET",
    path,
    status: 200,
    delayMs: 1500,
    body: {
      product: {
        id,
        title: "Slow",
        handle: "slow",
        status: "draft",
        description: null,
        thumbnail: null,
        updated_at: "2026-12-30T10:00:00.000Z",
      },
    },
  });
  await open(page);
  await expect(page.getByRole("status").filter({ hasText: "Loading…" })).toBeAttached();
  await expect(page.getByRole("heading", { level: 1, name: "Slow" })).toBeVisible();
  await expect(card(page, "Basics").getByLabel("Name")).toHaveValue("Slow");
});

test("not found, or not a product address: a way back to the list", async ({ page }) => {
  await open(page, editor, "prod_01JG3Z8Q4W5E6R7T8Y9W0V1404");
  await expect(page.getByRole("heading", { name: "Product not found" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to products" })).toHaveAttribute(
    "href",
    "/catalogue",
  );
  await shot(page, "product-not-found");
  await fetch(`${fake}/log/reset`, { method: "POST" });
  await open(page, editor, "not-an-id");
  await expect(page.getByRole("heading", { name: "Product not found" })).toBeVisible();
  const log = (await (await fetch(`${fake}/log`)).json()) as string[];
  expect(log.filter((l) => l.includes("/admin/products"))).toEqual([]);
});

test("the keyboard reaches every field and Save", async ({ page }) => {
  await open(page);
  const name = card(page, "Basics").getByLabel("Name");
  // Save shows once something changed.
  await name.fill("Dome Camera 4MP v3");
  await page.keyboard.press("Tab");
  await expect(card(page, "Basics").getByLabel("Description")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(card(page, "Basics").getByLabel("Page address")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(card(page, "Basics").getByRole("button", { name: "Save" })).toBeFocused();
});

test("B06 layout at 1440, 768 and 390: sticky header, no sideways scroll", async ({ page }) => {
  await open(page, {
    role: "owner",
    permissions: [
      "catalogue.view",
      "catalogue.edit",
      "prices.view",
      "prices.edit",
      "cost.view",
      "cost.edit",
    ],
    hidden_menu: [],
  });
  await expect(card(page, "Basics").getByText("Cash price", { exact: true })).toBeVisible();
  for (const [width, height] of [
    [1440, 1000],
    [768, 1024],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, `product-b06-${width}`);
    const scroll = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scroll).toBeLessThanOrEqual(width);
  }
  // From md the title stays in view while the cards scroll.
  await page.setViewportSize({ width: 1440, height: 900 });
  await card(page, "Model, warranty and key specs").scrollIntoViewIfNeeded();
  await expect(page.getByRole("heading", { level: 1 })).toBeInViewport();
  await page.screenshot({
    path: `${process.env.SHOTS_DIR ?? "test-results"}/product-b06-1440-scrolled.png`,
  });
});

test("leaving with unsaved changes asks first, in the app too", async ({ page }) => {
  await open(page);
  await card(page, "Basics").getByLabel("Name").fill("Not saved yet");
  let asked = "";
  page.once("dialog", (d) => {
    asked = d.message();
    void d.dismiss();
  });
  await page.getByRole("link", { name: "Catalogue" }).click();
  expect(asked).toBe("You have changes that are not saved. Leave this page and lose them?");
  await expect(page).toHaveURL(new RegExp(`/catalogue/products/${id}$`));
  await expect(card(page, "Basics").getByLabel("Name")).toHaveValue("Not saved yet");
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("link", { name: "Catalogue" }).click();
  await expect(page).toHaveURL(/\/catalogue$/);
});

test("a refused address is named next to the field, not as a failed read", async ({ page }) => {
  await open(page);
  await fakePost("/fake/answer", { method: "POST", path, status: 400, body: { message: "x" } });
  const basics = card(page, "Basics");
  await basics.getByLabel("Page address").fill("Bad Address!");
  await basics.getByRole("button", { name: "Save" }).click();
  await expect(basics.getByText(/^This address cannot be used/)).toBeVisible();
  await expect(basics.getByLabel("Page address")).toBeFocused();
  await expect(basics.getByText("could not be loaded", { exact: false })).toHaveCount(0);
});

test("long brand and category lists keep one readable row per option", async ({ page }) => {
  // A real catalogue has dozens of each (owner's preview, review of #2374): the rows must not
  // shrink to fit the scrolling list.
  const many = Array.from({ length: 40 }, (_, i) => i + 1);
  const brands = {
    method: "GET",
    path: "/admin/brands",
    status: 200,
    body: {
      brands: many.map((n) => ({ id: `brand_many_${n}`, name: `Brand ${n}` })),
      count: 60,
    },
  };
  // Twice: the Brand card reads the list and, for its suggestion, the brands named in the title.
  await fakePost("/fake/answer", brands);
  await fakePost("/fake/answer", brands);
  await fakePost("/fake/answer", {
    method: "GET",
    path: "/admin/product-categories",
    status: 200,
    body: {
      product_categories: many.map((n) => ({
        id: `pcat_many_${n}`,
        name: `Category ${n}`,
        parent_category_id: null,
      })),
      count: 40,
    },
  });
  await open(page);
  // The pickers' lists (B06 Comboboxes) replace the long radio and checkbox lists.
  for (const [name, list, last] of [
    ["Brand", "Search brands", "Brand 40"],
    ["Categories", "Search categories", "Category 40"],
  ] as const) {
    await card(page, name).getByRole("combobox").click();
    const listbox = page.getByRole("listbox", { name: list });
    await expect(listbox.getByRole("option", { name: last })).toBeAttached();
    const rows = listbox.getByRole("option");
    expect(await rows.count()).toBeGreaterThan(30);
    const [first, second] = [await rows.nth(0).boundingBox(), await rows.nth(1).boundingBox()];
    expect(first!.height, `${name} row height`).toBeGreaterThanOrEqual(24);
    expect(second!.height, `${name} row height`).toBeGreaterThanOrEqual(24);
    expect(second!.y, `${name} rows overlap`).toBeGreaterThanOrEqual(first!.y + first!.height);
    await card(page, name).getByRole("combobox").press("Escape");
  }
  await shot(page, "product-long-lists");
});

test("⌘K to another product asks first while a card has changes", async ({ page }) => {
  await open(page);
  const name = card(page, "Basics").getByLabel("Name");
  await name.fill("Not saved yet");
  await page.getByRole("button", { name: /Ask or jump anywhere/ }).click();
  const palette = page.getByRole("dialog");
  await palette.getByRole("combobox").fill("TN-NVR");
  const other = palette.getByRole("option", { name: /Zenit Recorder 16/ });
  page.once("dialog", (d) => void d.dismiss());
  await other.click();
  await expect(page).toHaveURL(new RegExp(`/catalogue/products/${id}$`));
  await expect(name).toHaveValue("Not saved yet");
  page.once("dialog", (d) => void d.accept());
  await other.click();
  await expect(page).toHaveURL(/\/catalogue\/products\/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2D$/);
});

/** Every question the page asks, of any kind, answered with `answer`. */
function questions(page: Page, answer: "accept" | "dismiss") {
  const asked: string[] = [];
  page.on("dialog", (d) => {
    asked.push(d.type());
    void (answer === "accept" ? d.accept() : d.dismiss());
  });
  return asked;
}

test("Back to a page of this app asks first, once", async ({ page }) => {
  await open(page);
  await page.getByRole("link", { name: "Catalogue" }).click();
  await expect(page).toHaveURL(/\/catalogue$/);
  await page.evaluate(() => history.back());
  const name = card(page, "Basics").getByLabel("Name");
  await name.fill("Not saved yet");
  const asked = questions(page, "dismiss");
  await page.evaluate(() => history.forward());
  await expect.poll(() => asked.length).toBe(1);
  await expect(page).toHaveURL(new RegExp(`/catalogue/products/${id}$`));
  await expect(name).toHaveValue("Not saved yet");
});

test("Forward, and several steps at once, ask first too", async ({ page }) => {
  await open(page);
  await page.getByRole("link", { name: "Catalogue" }).click();
  await page.getByRole("link", { name: "Zenit Cable" }).click();
  await expect(page).toHaveURL(/\/catalogue\/products\/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2E$/);
  await page.evaluate(() => history.go(-2));
  await expect(page).toHaveURL(new RegExp(`/catalogue/products/${id}$`));
  const name = card(page, "Basics").getByLabel("Name");
  await name.fill("Not saved yet");
  const asked = questions(page, "dismiss");
  await page.evaluate(() => history.go(2));
  await expect.poll(() => asked.length).toBe(1);
  await page.evaluate(() => history.forward());
  await expect.poll(() => asked.length).toBe(2);
  await expect(page).toHaveURL(new RegExp(`/catalogue/products/${id}$`));
  await expect(name).toHaveValue("Not saved yet");
});

test("Back to a page loaded on its own asks once, with the browser's question", async ({
  page,
}) => {
  await open(page);
  await page.goto("/catalogue");
  await page.goto(`/catalogue/products/${id}`);
  const name = card(page, "Basics").getByLabel("Name");
  await name.click();
  await name.fill("Not saved yet");
  const asked = questions(page, "dismiss");
  await page.evaluate(() => history.back());
  await expect.poll(() => asked.length).toBe(1);
  await page.waitForTimeout(300);
  expect(asked).toEqual(["beforeunload"]);
  await expect(page).toHaveURL(new RegExp(`/catalogue/products/${id}$`));
});

test("a rail link asks once", async ({ page }) => {
  await open(page);
  await card(page, "Basics").getByLabel("Name").fill("Not saved yet");
  const asked = questions(page, "accept");
  await page.getByRole("link", { name: "Catalogue" }).click();
  await expect(page).toHaveURL(/\/catalogue$/);
  await page.waitForTimeout(300);
  expect(asked).toEqual(["confirm"]);
});

test("a step on this same page (Photos) asks nothing", async ({ page }) => {
  await open(page, editor, `${id}?new=1`);
  await card(page, "Basics").getByLabel("Name").fill("Not saved yet");
  const asked = questions(page, "dismiss");
  await page
    .getByRole("region", { name: "Next steps" })
    .getByRole("link", { name: "Add photos" })
    .click();
  await expect(page).toHaveURL(/#photos$/);
  await page.waitForTimeout(300);
  expect(asked).toEqual([]);
});

test("Load again on one card: a card with typing stops instead of writing over the change", async ({
  page,
}) => {
  // Review of PR 2409: the shared version moved on and Basics then wrote over a colleague.
  await open(page);
  const basics = card(page, "Basics");
  await basics.getByLabel("Name").fill("My name");
  await fakePost("/fake/product/touch", {});
  const brand = card(page, "Brand");
  await choose(page, "Brand", "clear", "Clearview");
  await brand.getByRole("button", { name: "Save" }).click();
  await brand.getByRole("button", { name: "Load again" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dome Camera 4MP (changed)");
  await expect(basics.getByLabel("Name")).toHaveValue("My name");
  await basics.getByRole("button", { name: "Save" }).click();
  await expect(basics.getByText("Someone else changed this meanwhile")).toBeVisible();
  expect(await writes()).toEqual([]);
  const res = await fetch(`${fake}/fake/state`);
  expect(((await res.json()) as { title: string }).title).toBe("Dome Camera 4MP (changed)");
  // Its own Load again then shows the change.
  await basics.getByRole("button", { name: "Load again" }).click();
  await expect(card(page, "Basics").getByLabel("Name")).toHaveValue("Dome Camera 4MP (changed)");
});

test("Load again fills only its own card: typing in the others stays", async ({ page }) => {
  await open(page);
  await card(page, "Basics").getByLabel("Description").fill("Still mine.");
  await fakePost("/fake/answer", { method: "POST", path, status: 409, body: { message: "x" } });
  const brand = card(page, "Brand");
  await choose(page, "Brand", "clear", "Clearview");
  await brand.getByRole("button", { name: "Save" }).click();
  await brand.getByRole("button", { name: "Load again" }).click();
  await expect(brand.getByRole("combobox")).toHaveValue("Acme Vision");
  await expect(card(page, "Basics").getByLabel("Description")).toHaveValue("Still mine.");
});

test("brands that cannot be read: said so, with Retry", async ({ page }) => {
  const down = { method: "GET", path: "/admin/brands", status: 503, body: { message: "down" } };
  // The list and the suggestion read both fail.
  await fakePost("/fake/answer", down);
  await fakePost("/fake/answer", down);
  await open(page);
  const brand = card(page, "Brand");
  await expect(
    brand.getByText("The brands could not be read. Try again in a moment."),
  ).toBeVisible();
  await brand.getByRole("button", { name: "Retry" }).click();
  await expect(brand.getByRole("button", { name: "Retry" })).toHaveCount(0);
  await brand.getByRole("combobox").click();
  await expect(
    page.getByRole("listbox", { name: "Search brands" }).getByRole("option").first(),
  ).toBeVisible();
});
