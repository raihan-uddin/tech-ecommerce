import { expect, test, type Page } from "@playwright/test";

// Issue 2318: Add product, on the fake API (e2e/fake-medusa.mjs, block "Add a new product").
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const manager = {
  role: "manager",
  permissions: ["catalogue.view", "catalogue.edit", "prices.view", "prices.edit"],
  hidden_menu: [],
};
const writer = {
  role: "content_seo",
  permissions: ["catalogue.view", "catalogue.edit_content"],
  hidden_menu: [],
};
const ACME = "brand_01JG3Z8Q4W5E6R7T8Y9W0V1B01";
const DOME = "pcat_01JG3Z8Q4W5E6R7T8Y9W0V1C03";
const MADE = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1N01";
const MADE_VARIANT = "variant_01JG3Z8Q4W5E6R7T8Y9W0V1N01";

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

async function fakePost(route: string, body: unknown) {
  await fetch(`${fake}${route}`, { method: "POST", body: JSON.stringify(body) });
}

/** The next answer to `method path`, once (e2e/states.spec.ts). */
const answer = (method: string, path: string, status: number, body: unknown = {}) =>
  fakePost("/fake/answer", { method, path, status, body });

async function sent(path: string): Promise<unknown> {
  return (await fetch(`${fake}/fake/body?path=${path}`)).json();
}

async function made(): Promise<{ id: string; status: string }[]> {
  return (await fetch(`${fake}/fake/made`)).json();
}

async function requests(prefix: string): Promise<string[]> {
  const log = (await (await fetch(`${fake}/log`)).json()) as string[];
  return log.filter((l) => l.startsWith(prefix));
}

async function signIn(page: Page, as: Record<string, unknown> = manager) {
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
}

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

/** Type into a picker (Combobox) and click the suggestion. */
async function pick(page: Page, label: string, typed: string, option: RegExp) {
  await page.getByRole("combobox", { name: label }).fill(typed);
  await page.getByRole("option", { name: option }).click();
}

async function fill(
  page: Page,
  values: { name?: string; sku?: string; price?: string; description?: string } = {},
) {
  await page.getByLabel("Name").fill(values.name ?? "Dome Camera 4MP IR");
  await page.getByLabel("SKU").fill(values.sku ?? "DC-4MP-02");
  await pick(page, "Brand", "Acme Vision", /^Acme Vision/);
  await pick(page, "Category", "Dome", /^Security › Cameras › Dome/);
  if (values.price !== "") await page.getByLabel("Cash price (Tk)").fill(values.price ?? "4500");
  if (values.description) await page.getByLabel("Description (optional)").fill(values.description);
}

const create = (page: Page) => page.getByRole("button", { name: "Create as draft" }).click();

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("Add product leads to a short form; Create as draft makes a ready draft and opens it", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/catalogue");
  await page.getByRole("link", { name: "Add product" }).click();
  await expect(page).toHaveURL(/\/catalogue\/products\/new$/);
  await expect(page.getByRole("heading", { level: 1, name: "New product" })).toBeVisible();
  await fill(page, { description: "A 4 MP dome camera." });
  await shot(page, "new-product-form-1440");
  await create(page);

  await expect(page).toHaveURL(`/catalogue/products/${MADE}?new=1`);
  await expect(page.getByRole("heading", { level: 1, name: "Dome Camera 4MP IR" })).toBeVisible();
  await expect(page.locator("main header h1 + p")).toHaveText(/^Draft\s*SKU: DC-4MP-02/);
  expect(await sent("/admin/products")).toEqual({
    title: "Dome Camera 4MP IR",
    description: "A 4 MP dome camera.",
    status: "draft",
    sales_channels: [{ id: "sc_01JG3Z8Q4W5E6R7T8Y9W0V1S01" }],
    categories: [{ id: DOME }],
    options: [{ title: "Default option", values: ["Default option value"] }],
    variants: [
      {
        title: "Default variant",
        sku: "DC-4MP-02",
        options: { "Default option": "Default option value" },
        manage_inventory: true,
        allow_backorder: false,
        prices: [{ currency_code: "bdt", amount: 4500 }],
      },
    ],
    additional_data: { brand_id: ACME },
  });
  // Price and brand go with the create: no second write.
  expect(await requests("POST /admin/")).toEqual(["POST /admin/products"]);

  // The next steps, each a link to its card; stock is left out for now (owner, 31 Dec).
  const steps = page.getByRole("region", { name: "Next steps" });
  await expect(steps.getByRole("link")).toHaveText(["Add photos", "Check and publish"]);
  await shot(page, "new-product-next-steps");
  // Each step leads to a section that is there on this screen.
  for (const [link, section] of [
    ["Add photos", "Photos"],
    ["Check and publish", "Status"],
  ] as const) {
    await steps.getByRole("link", { name: link }).click();
    await expect(page.getByRole("region", { name: section })).toBeInViewport();
  }

  // Publish names what is still missing (here: the photo) and asks to confirm.
  await steps.getByRole("link", { name: "Check and publish" }).click();
  await expect(page).toHaveURL(/#status$/);
  const status = page.getByRole("region", { name: "Status" });
  await status.getByRole("radio", { name: "Published" }).check();
  await status.getByRole("button", { name: "Save" }).click();
  const dialog = page.getByRole("dialog", { name: "Publish with something missing?" });
  await expect(dialog.getByRole("listitem")).toHaveText([
    "No photo, or the photo is marked for replacing",
  ]);
  await shot(page, "new-product-publish-check");
  await dialog.getByRole("button", { name: "Publish anyway" }).click();
  await expect(status.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect((await made())[0]!.status).toBe("published");
});

test("leaving a typed form asks first; an empty one leaves at once (issue 2400)", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/catalogue/products/new");
  const asked: string[] = [];
  page.on("dialog", (d) => {
    asked.push(d.message());
    void d.dismiss();
  });
  // Nothing typed: nothing to lose.
  await page.getByRole("link", { name: "Catalogue" }).click();
  await expect(page).toHaveURL(/\/catalogue$/);
  expect(asked).toEqual([]);

  await page.goto("/catalogue/products/new");
  await page.getByLabel("Name").fill("Dome Camera 4MP IR");
  await page.getByRole("link", { name: "Catalogue" }).click();
  await expect
    .poll(() => asked)
    .toEqual(["You have changes that are not saved. Leave this page and lose them?"]);
  await expect(page).toHaveURL(/\/catalogue\/products\/new$/);
  await expect(page.getByLabel("Name")).toHaveValue("Dome Camera 4MP IR");

  // Created: opening the new draft asks nothing.
  await page.getByLabel("Name").fill("");
  await fill(page);
  await create(page);
  await expect(page).toHaveURL(`/catalogue/products/${MADE}?new=1`);
  expect(asked).toHaveLength(1);
});

test("a role that may not create products sees no button, and the address refuses", async ({
  page,
}) => {
  await signIn(page, writer);
  await page.goto("/catalogue");
  await expect(page.getByRole("heading", { level: 1, name: "Products" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Add product" })).toHaveCount(0);
  await page.goto("/catalogue/products/new");
  await expect(page.getByText("Your role does not allow this")).toBeVisible();
  await expect(page.getByLabel("SKU")).toHaveCount(0);
  // catalogue.edit without prices.edit is not enough either: a product is made with its price.
  await signIn(page, { ...writer, permissions: ["catalogue.view", "catalogue.edit"] });
  await page.goto("/catalogue/products/new");
  await expect(page.getByText("Your role does not allow this")).toBeVisible();
  expect(await requests("POST /admin/")).toEqual([]);
});

test("asks for what is missing and a whole-taka price before sending anything", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/catalogue/products/new");
  await create(page);
  await expect(page.getByText("Enter a name.")).toBeVisible();
  await expect(page.getByText("Enter the SKU.")).toBeVisible();
  await expect(page.getByText("Choose a category.")).toBeVisible();
  await expect(page.getByText("Enter the price.")).toBeVisible();
  // The first refused field has the focus, for the keyboard.
  await expect(page.getByLabel("Name")).toBeFocused();
  await shot(page, "new-product-errors");
  await fill(page, { price: "4500.50" });
  await create(page);
  await expect(
    page.getByText("Enter a whole number of taka above 0, for example 18,500."),
  ).toBeVisible();
  await expect(page.getByLabel("Cash price (Tk)")).toBeFocused();
  await page.getByLabel("Cash price (Tk)").fill("100000001");
  await create(page);
  await expect(page.getByText("The price can be at most 10,00,00,000 taka.")).toBeVisible();
  expect(await requests("POST /admin/")).toEqual([]);
});

test("a SKU another product has is named before saving, and a server refusal the same way", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/catalogue/products/new");
  await fill(page, { sku: "dc-4mp-01" });
  await create(page);
  const taken = page.getByText("Another product already has this SKU. Use a different one.");
  await expect(taken).toBeVisible();
  await expect(page.getByLabel("SKU")).toBeFocused();
  expect(await requests("POST /admin/")).toEqual([]);

  // The search misses it (another person was quicker); the API refuses it: the same sentence.
  await answer("GET", "/admin/products-overview", 200, { products: [], count: 0 });
  await page.getByLabel("SKU").fill("DC-4MP-01");
  await expect(taken).toBeHidden();
  await create(page);
  await expect(taken).toBeVisible();
  expect(await requests("POST /admin/")).toEqual(["POST /admin/products"]);
  expect(await made()).toEqual([]);
  await expect(page.getByLabel("Name")).toHaveValue("Dome Camera 4MP IR");
});

test("call for price: made with no cash price, then call for price switched on", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/catalogue/products/new");
  await fill(page, { price: "" });
  await page.getByRole("radio", { name: "Call for price" }).check();
  await expect(page.getByLabel("Cash price (Tk)")).toHaveCount(0);
  await shot(page, "new-product-call-for-price");
  await create(page);
  await expect(page).toHaveURL(`/catalogue/products/${MADE}?new=1`);
  const body = (await sent("/admin/products")) as { variants: { prices: unknown[] }[] };
  expect(body.variants[0]!.prices).toEqual([]);
  expect(await sent(`/admin/variants/${MADE_VARIANT}/pricing`)).toEqual({
    card_amount: null,
    call_for_price: true,
  });
});

test("a failed later step leaves the draft with a Finish this product note", async ({ page }) => {
  await signIn(page);
  await page.goto("/catalogue/products/new");
  await fill(page);
  await page.getByRole("radio", { name: "Call for price" }).check();
  await answer("POST", `/admin/variants/${MADE_VARIANT}/pricing`, 503, { error: "unavailable" });
  await create(page);
  const note = page.getByRole("status").filter({ hasText: "Finish this product" });
  await expect(note).toBeVisible();
  await expect(note).toContainText("call for price is not switched on yet");
  await expect(note.getByRole("link", { name: "Open the product" })).toHaveAttribute(
    "href",
    `/catalogue/products/${MADE}?new=1`,
  );
  await shot(page, "new-product-unfinished");
  expect(await made()).toHaveLength(1);
  await note.getByRole("button", { name: "Try again" }).click();
  await expect(page).toHaveURL(`/catalogue/products/${MADE}?new=1`);
  expect(await made()).toHaveLength(1);
});

test("call for price without the variant in the answer: only opening the product is offered", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/catalogue/products/new");
  await fill(page);
  await page.getByRole("radio", { name: "Call for price" }).check();
  await answer("POST", "/admin/products", 200, { product: { id: MADE } });
  await create(page);
  const note = page.getByRole("status").filter({ hasText: "Finish this product" });
  await expect(note).toContainText("Open the product to finish it.");
  await expect(note.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await expect(note.getByRole("link", { name: "Open the product" })).toHaveAttribute(
    "href",
    `/catalogue/products/${MADE}?new=1`,
  );
  expect(await requests("POST /admin/variants")).toEqual([]);
});

test("the API down or refusing: the typed form stays, the reason is shown, nothing is made", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/catalogue/products/new");
  await fill(page, { description: "Kept." });
  await answer("POST", "/admin/products", 503, { error: "unavailable" });
  await create(page);
  await expect(
    page.getByRole("alert").filter({ hasText: "The shop's server does not answer" }),
  ).toBeVisible();
  await expect(page.getByLabel("Name")).toHaveValue("Dome Camera 4MP IR");
  await expect(page.getByLabel("SKU")).toHaveValue("DC-4MP-02");
  await expect(page.getByLabel("Cash price (Tk)")).toHaveValue("4500");
  await expect(page.getByLabel("Description (optional)")).toHaveValue("Kept.");
  await shot(page, "new-product-api-down");

  await answer("POST", "/admin/products", 403, { message: "forbidden" });
  await create(page);
  await expect(
    page.getByRole("alert").filter({ hasText: "Your role does not allow this" }),
  ).toBeVisible();

  await answer("POST", "/admin/products", 400, { message: "Product with handle already exists" });
  await create(page);
  await expect(
    page.getByRole("alert").filter({ hasText: "The shop did not accept this product" }),
  ).toBeVisible();
  expect(await made()).toEqual([]);

  // Then it works with the same typing.
  await create(page);
  await expect(page).toHaveURL(`/catalogue/products/${MADE}?new=1`);
});

test("works at 1280 px and on a tablet", async ({ page }) => {
  await signIn(page);
  for (const [name, width, height] of [
    ["1280", 1280, 800],
    ["tablet", 820, 1180],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto("/catalogue/products/new");
    await fill(page);
    await expect(page.getByRole("button", { name: "Create as draft" })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow, name).toBe(false);
    await shot(page, `new-product-form-${name}`);
  }
});

// Issue 2368: "Already in the shop?" while the name or SKU is typed.
test("already in the shop: up to 5 products with the name or SKU, opening in a new tab", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/catalogue/products/new");
  const box = page.getByRole("region", { name: "Already in the shop?" });

  // Under 3 characters: no search at all.
  await page.getByLabel("Name").fill("Ac");
  await page.waitForTimeout(700);
  await expect(box).toHaveCount(0);
  expect(await requests("GET /admin/products-overview")).toEqual([]);

  await page.getByLabel("Name").fill("acme");
  const links = box.getByRole("link");
  await expect(links).toHaveText([
    "Acme Dome 4MP (opens in a new tab)",
    "Acme Bullet range (opens in a new tab)",
  ]);
  await expect(links.first()).toHaveAttribute(
    "href",
    "/catalogue/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B",
  );
  await expect(links.first()).toHaveAttribute("target", "_blank");
  await expect(box.getByText("TN-CAM-0002 · TN-CAM-0003 · Active")).toBeVisible();
  // One search for the pause, not one per key.
  expect(await requests("GET /admin/products-overview")).toHaveLength(1);

  // The SKU typed last is what is searched; at most five.
  await page.getByLabel("SKU").fill("tn-pc");
  await expect(links).toHaveCount(5);
  await expect(links.first()).toHaveText("Patch cord 01 (opens in a new tab)");
  await page.getByLabel("SKU").fill("TN-NVR-0016");
  await expect(links).toHaveText(["Zenit Recorder 16 (opens in a new tab)"]);
  await expect(box.getByText("TN-NVR-0016 · Draft")).toBeVisible();

  // Nothing found: nothing shown.
  await page.getByLabel("SKU").fill("DC-4MP-02");
  await expect(box).toHaveCount(0);
});

test("already in the shop: silent when the search fails, and never blocks creating", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/catalogue/products/new");
  await answer("GET", "/admin/products-overview", 500, { message: "boom" });
  await page.getByLabel("Name").fill("Acme Dome");
  await expect.poll(() => requests("GET /admin/products-overview")).toHaveLength(1);
  await expect(page.getByRole("region", { name: "Already in the shop?" })).toHaveCount(0);
  await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);

  // A match shown does not stop Create as draft.
  await fill(page, { name: "Acme Dome" });
  await page.getByLabel("Name").fill("Acme Dome 4MP");
  await expect(
    page.getByRole("region", { name: "Already in the shop?" }).getByRole("link"),
  ).toHaveCount(1);
  await create(page);
  await expect(page).toHaveURL(`/catalogue/products/${MADE}?new=1`);
});

test("already in the shop: fits at 1440 and 390", async ({ page }) => {
  await signIn(page);
  for (const [width, height] of [
    [1440, 960],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto("/catalogue/products/new");
    await page.getByLabel("Name").fill("Acme");
    await expect(
      page.getByRole("region", { name: "Already in the shop?" }).getByRole("link"),
    ).toHaveCount(2);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow, String(width)).toBe(false);
    await shot(page, `new-product-already-${width}`);
  }
});

// Issue 2360, slice 4: B06 card style, pickers that suggest and create, address from the name.
test("pickers suggest the brand and category named in the name", async ({ page }) => {
  await signIn(page);
  await page.goto("/catalogue/products/new");
  await page.getByLabel("Name").fill("Bolt Networks Dome Camera 4MP");
  await page.getByRole("combobox", { name: "Brand" }).focus();
  await expect(page.getByRole("option").first()).toHaveText("Bolt Networks");
  await page.getByRole("combobox", { name: "Category" }).focus();
  await expect(page.getByRole("option").nth(0)).toHaveText("Security › Cameras › Dome");
  await expect(page.getByRole("option").nth(1)).toHaveText("Security › Cameras");
  await shot(page, "new-product-suggest-1440");
});

test("the brand picker searches every brand on the server and still suggests (issue 2339)", async ({
  page,
}) => {
  // 60 brands before the seeded ones: Bolt Networks is not on the first page of brands.
  await fakePost("/fake/brands", { fillers: 60 });
  await signIn(page);
  await page.goto("/catalogue/products/new");
  // A brand named in the name is suggested even when it is past the first page.
  await page.getByLabel("Name").fill("Clearview Recorder 8");
  const brand = page.getByRole("combobox", { name: "Brand" });
  await brand.focus();
  await expect(page.getByRole("option").first()).toHaveText("Clearview");
  await expect(page.getByRole("option", { name: /^Bolt Networks/ })).toHaveCount(0);
  // Typing asks the server: a brand past the first page is found and chosen.
  await brand.fill("bolt");
  await page.getByRole("option", { name: /^Bolt Networks/ }).click();
  await expect(brand).toHaveValue("Bolt Networks");
});

test("Create a brand is offered only once the search for that exact name has answered (issue 2339)", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/catalogue/products/new");
  const brand = page.getByRole("combobox", { name: "Brand" });
  const create = page.getByRole("option", { name: /^Create “/ });
  // The first list is in before the slow answer is scripted.
  await brand.focus();
  await expect(page.getByRole("option", { name: /^Acme Vision/ })).toBeVisible();

  // A slow answer without the brand: "Searching…" and no Create until it arrives, then Create.
  await fakePost("/fake/answer", {
    method: "GET",
    path: "/admin/brands",
    status: 200,
    body: { brands: [], count: 0 },
    delayMs: 1500,
  });
  await brand.fill("Nova Optics");
  await expect(page.getByText("Searching…").first()).toBeVisible();
  await expect(create).toHaveCount(0);
  await expect(page.getByRole("option", { name: "Create “Nova Optics”" })).toBeVisible();
  await expect(page.getByText("Searching…")).toHaveCount(0);

  // A slow answer that holds the brand (any case): never a Create, the brand is offered instead.
  await fakePost("/fake/answer", {
    method: "GET",
    path: "/admin/brands",
    status: 200,
    body: { brands: [{ id: "brand_01JG3Z8Q4W5E6R7T8Y9W0V1B09", name: "Orbit Optics" }], count: 1 },
    delayMs: 1500,
  });
  await brand.fill("orbit optics");
  await expect(page.getByText("Searching…").first()).toBeVisible();
  await expect(create).toHaveCount(0);
  await expect(page.getByRole("option", { name: /^Orbit Optics/ })).toBeVisible();
  await expect(create).toHaveCount(0);
  expect(await sent("/admin/brands")).toBeNull();
});

test("a missing brand and category are added from their pickers and used", async ({ page }) => {
  await signIn(page);
  await page.goto("/catalogue/products/new");
  await page.getByLabel("Name").fill("Nova Thermal 2MP");
  await page.getByLabel("SKU").fill("NV-T2");
  await page.getByRole("combobox", { name: "Brand" }).fill("Nova Optics");
  await page.getByRole("option", { name: "Create “Nova Optics”" }).click();
  // A brand is live at once: it is asked first, and going back adds nothing.
  const ask = page.getByRole("dialog", { name: "Add the brand “Nova Optics”?" });
  await ask.getByRole("button", { name: "Go back" }).click();
  expect(await sent("/admin/brands")).toBeNull();
  await page.getByRole("combobox", { name: "Brand" }).fill("Nova Optics");
  await page.getByRole("option", { name: "Create “Nova Optics”" }).click();
  await shot(page, "new-product-confirm-brand-1440");
  await ask.getByRole("button", { name: "Add brand" }).click();
  await expect(page.getByText("Brand “Nova Optics” added.")).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Brand" })).toHaveValue("Nova Optics");
  expect(await sent("/admin/brands")).toEqual({ name: "Nova Optics" });

  // "Dome" exists (as Security › Cameras › Dome): no second one is offered.
  await page.getByRole("combobox", { name: "Category" }).fill("dome");
  await expect(page.getByRole("option", { name: /Security › Cameras › Dome/ })).toBeVisible();
  await expect(page.getByRole("option", { name: /^Create/ })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Category" })).toHaveAttribute(
    "aria-required",
    "true",
  );
  await page.getByRole("combobox", { name: "Category" }).fill("Thermal");
  await page.getByRole("option", { name: "Create “Thermal”" }).click();
  await expect(
    page.getByText("Category “Thermal” added, hidden in the shop for now."),
  ).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Category" })).toHaveValue("Thermal");
  expect(await sent("/admin/product-categories")).toEqual({ name: "Thermal" });

  await page.getByLabel("Cash price (Tk)").fill("9000");
  await create(page);
  await expect(page).toHaveURL(`/catalogue/products/${MADE}?new=1`);
  expect(await sent("/admin/products")).toMatchObject({
    categories: [{ id: "pcat_01JG3Z8Q4W5E6R7T8Y9W0V1N05" }],
    additional_data: { brand_id: "brand_01JG3Z8Q4W5E6R7T8Y9W0V1N04" },
  });
});

test("Make from name fills the page address; both go with the create, commas and all", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/catalogue/products/new");
  const address = page.getByLabel("Page address (optional)");
  const make = page.getByRole("button", { name: "Make from name" });
  await expect(make).toBeDisabled();
  // Grouping commas are fine, as on the price tile (issue 2400).
  await fill(page, { price: "1,18,500" });
  await expect(address).toHaveAttribute("placeholder", "dome-camera-4mp-ir");
  await make.click();
  await expect(address).toHaveValue("dome-camera-4mp-ir");
  await expect(make).toBeDisabled();
  await address.fill("dome-4mp");
  await create(page);
  await expect(page).toHaveURL(`/catalogue/products/${MADE}?new=1`);
  expect(await sent("/admin/products")).toMatchObject({
    handle: "dome-4mp",
    variants: [{ prices: [{ currency_code: "bdt", amount: 118500 }] }],
  });
});

test("the page address: a bad one and a taken one are named at the field", async ({ page }) => {
  await signIn(page);
  await page.goto("/catalogue/products/new");
  const address = page.getByLabel("Page address (optional)");
  await fill(page);
  await address.fill("Dome 4MP");
  await create(page);
  await expect(page.getByText("Use lower-case letters, numbers and single hyphens")).toBeVisible();
  await expect(address).toBeFocused();
  expect(await made()).toEqual([]);

  // Made from the name by the shop, and another product has it already.
  await address.fill("");
  await page.getByLabel("Name").fill("Dome Camera 4MP");
  await expect(address).toHaveAttribute("placeholder", "dome-camera-4mp");
  await create(page);
  await expect(
    page.getByText(
      "Another product already has the address made from this name (/dome-camera-4mp)",
    ),
  ).toBeVisible();
  await expect(address).toBeFocused();
  await expect(page.getByText("The shop did not accept this product")).toHaveCount(0);
  // A new name makes a new address: the old "taken" goes.
  await page.getByLabel("Name").fill("Dome Camera 4MP Pro");
  await expect(page.getByText("Another product already has the address")).toHaveCount(0);

  await address.fill("dome-camera-4mp-2");
  await create(page);
  await expect(page).toHaveURL(`/catalogue/products/${MADE}?new=1`);
});

test("while a brand is being added, Create waits and the brand picker is locked", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/catalogue/products/new");
  await fill(page);
  await fakePost("/fake/answer", {
    method: "POST",
    path: "/admin/brands",
    status: 201,
    delayMs: 2000,
    body: { brand: { id: "brand_01JG3Z8Q4W5E6R7T8Y9W0V1N09", name: "Slow Optics" } },
  });
  const brand = page.getByRole("combobox", { name: "Brand" });
  await brand.fill("Slow Optics");
  await page.getByRole("option", { name: "Create “Slow Optics”" }).click();
  await page
    .getByRole("dialog", { name: "Add the brand “Slow Optics”?" })
    .getByRole("button", { name: "Add brand" })
    .click();
  const submit = page.getByRole("button", { name: "Create as draft" });
  await expect(brand).toBeDisabled();
  await expect(submit).toBeDisabled();
  expect(await made()).toEqual([]);
  await expect(page.getByText("Brand “Slow Optics” added.")).toBeVisible();
  await expect(brand).toBeEnabled();
  await expect(brand).toHaveValue("Slow Optics");
  await expect(submit).toBeEnabled();
});

test("B06 layout for both sizes: no sideways scroll at 1440, 768 and 390", async ({ page }) => {
  await signIn(page);
  for (const [width, height] of [
    [1440, 960],
    [768, 1024],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto("/catalogue/products/new");
    await fill(page);
    // The name typed last is what "Already in the shop?" searches.
    await page.getByLabel("Name").fill("Acme Dome");
    await expect(page.getByRole("region", { name: "Already in the shop?" })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow, String(width)).toBe(false);
    await shot(page, `new-product-b-${width}`);
  }
});
