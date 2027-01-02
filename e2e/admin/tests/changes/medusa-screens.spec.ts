import { expect, test, type APIRequestContext } from "@playwright/test";
import {
  createProduct,
  firstLocation,
  ok,
  placeOrder,
  setStock,
  staffApi,
  storeApi,
} from "../../api.ts";
import { loaded, openScreen, ROLES, staffState } from "../../staff.ts";

// Medusa's own screens open for every staff role that may open them, with an order, a product and
// a customer in the shop. A list answers only with data the role may view, so some roles get less.

let screens: [screen: string, list: string][];
let product: { id: string; variants: { id: string }[] };
let order: { id: string; display_id: number };
let customerPage: string;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  const owner = await staffApi("owner");
  const sku = `E2E-SCREENS-${Date.now()}`;
  product = await createProduct(owner, { sku, manageInventory: true });
  const location = await firstLocation(owner);
  const item = await setStock(owner, sku, location.id, 7);
  order = await placeOrder(owner, await storeApi(owner), product.variants[0]!.id);
  const { customer } = await ok<{ customer: { id: string } }>(
    await owner.post("/admin/customers", {
      data: { email: `screens-${Date.now()}@example.invalid`, first_name: "Test" },
    }),
  );
  customerPage = `/customers/${customer.id}`;
  const group = await ok<{ customer_group: { id: string } }>(
    await owner.post("/admin/customer-groups", { data: { name: `Dealers ${Date.now()}` } }),
  );
  await ok(
    await owner.post(`/admin/customer-groups/${group.customer_group.id}/customers`, {
      data: { add: [customer.id] },
    }),
  );
  const first = async (list: string, key: string) =>
    (await ok<Record<string, { id: string }[]>>(await owner.get(`/admin/${list}?limit=1`)))[
      key
    ]![0]!.id;
  screens = [
    ["/orders", "orders"],
    [`/orders/${order.id}`, "orders"],
    ["/products", "products"],
    [`/products/${product.id}`, "products"],
    [`/products/${product.id}/variants/${product.variants[0]!.id}`, "products"],
    ["/categories", "product-categories"],
    ["/collections", "collections"],
    ["/customers", "customers"],
    [customerPage, "customers"],
    ["/customer-groups", "customer-groups"],
    ["/inventory", "inventory-items"],
    [`/inventory/${item}`, "inventory-items"],
    ["/reservations", "reservations"],
    ["/price-lists", "price-lists"],
    ["/settings/regions", "regions"],
    [`/settings/regions/${await first("regions", "regions")}`, "regions"],
    ["/settings/sales-channels", "sales-channels"],
    ["/settings/locations", "stock-locations"],
    [`/settings/locations/${location.id}`, "stock-locations"],
    // Its currency table needs the settings permission; without it Medusa opens the profile.
    ["/settings/store", "price-preferences"],
    ["/settings/return-reasons", "return-reasons"],
  ];
});

const mayList = async (api: APIRequestContext, list: string) =>
  (await api.get(`/admin/${list}?limit=1`)).status() === 200;

for (const role of ROLES) {
  test.describe(role, () => {
    test.use({ storageState: staffState(role) });

    test(`${role}: Medusa's screens open`, async ({ page }) => {
      test.setTimeout(180_000);
      const api = await staffApi(role);
      const broken: string[] = [];
      let screen = "";
      page.on("pageerror", (error) => broken.push(`${screen}: ${error.message}`));
      page.on("response", (res) => {
        if (new URL(res.url()).pathname.startsWith("/admin/") && res.status() >= 500)
          broken.push(`${screen}: ${res.status()} ${res.url()}`);
      });
      await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
      await expect(page.locator("main h1").first()).toBeVisible();
      const opened: string[] = [];
      for (const [path, list] of screens) {
        if (!(await mayList(api, list))) continue;
        screen = path;
        await page.goto(`/app${path}`, { waitUntil: "domcontentloaded" });
        await expect(page.locator("main h1, main h2").first(), path).toBeVisible();
        await loaded(page, path);
        if (await page.getByText(/^An error occurred$|^[45]\d\d - /).count())
          broken.push(`${path}: ${(await page.locator("body").innerText()).slice(-300)}`);
        opened.push(path);
      }
      test.info().annotations.push({ type: "opened", description: opened.join(" ") });
      expect(broken).toEqual([]);
      expect(opened.length).toBeGreaterThan(0);
    });
  });
}

test.describe("what a role may not view", () => {
  test("Warehouse: an order still says who gets the parcel", async ({ browser }) => {
    // A new order, so that it is on the first page whatever other tests have ordered since.
    const owner = await staffApi("owner");
    const fresh = await placeOrder(owner, await storeApi(owner), product.variants[0]!.id);
    const page = await (
      await browser.newContext({ storageState: staffState("warehouse_stock") })
    ).newPage();
    await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
    await openScreen(page, "/orders");
    await expect(page.getByRole("row", { name: `#${fresh.display_id}` })).toContainText(/01\d{9}/);
  });

  test("Writer: a product never looks sold out", async ({ browser }) => {
    const page = await (await browser.newContext({ storageState: staffState("writer") })).newPage();
    await page.goto(`/app/products/${product.id}`, { waitUntil: "domcontentloaded" });
    const row = page.getByRole("row", { name: /E2E-SCREENS-/ });
    await expect(row).toBeVisible();
    await expect(row).not.toContainText(/\d+ available/);
  });

  test("Writer: Edit prices is not offered, and its address opens the product", async ({
    browser,
  }) => {
    const page = await (await browser.newContext({ storageState: staffState("writer") })).newPage();
    const variant = `/products/${product.id}/variants/${product.variants[0]!.id}`;
    for (const path of [`/products/${product.id}`, variant]) {
      await page.goto(`/app${path}/prices`, { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(new RegExp(`/app${path}$`));
      await expect(page.locator("main h1").first()).toBeVisible();
      await expect(page.locator('a[href$="/prices"]:visible')).toHaveCount(0);
    }
  });

  test("Owner: Edit prices opens", async ({ browser }) => {
    const page = await (await browser.newContext({ storageState: staffState("owner") })).newPage();
    await page.goto(`/app/products/${product.id}/prices`, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page).toHaveURL(/\/prices$/);
  });

  for (const [role, may] of [
    ["manager", false],
    ["owner", true],
  ] as const) {
    test(`${role}: a customer's groups ${may ? "can" : "can't"} be changed there`, async ({
      browser,
    }) => {
      const page = await (await browser.newContext({ storageState: staffState(role) })).newPage();
      const add = `/app${customerPage}/add-customer-groups`;
      await page.goto(add, { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(new RegExp(`${may ? add : `/app${customerPage}`}$`));
      await page.goto(`/app${customerPage}`, { waitUntil: "domcontentloaded" });
      const row = page.getByRole("row", { name: /Dealers \d+/ });
      await expect(row).toBeVisible();
      const shown = may ? 1 : 0;
      await expect(page.locator(`a[href="${add}"]:visible`)).toHaveCount(shown);
      await expect(row.getByRole("checkbox")).toHaveCount(shown);
      await expect(row.getByRole("button")).toHaveCount(shown);
      // The rest of the page keeps its buttons.
      await expect(page.locator("main").getByRole("button").first()).toBeVisible();
    });
  }

  // The server's answer is played in the browser: no default role but the Owner saves settings.
  test("a region refused for its VAT values says so in বাংলা", async ({ browser }) => {
    const page = await (await browser.newContext({ storageState: staffState("owner") })).newPage();
    // TAX_OWNER_ONLY in apps/backend/src/lib/tax-setting-text.ts.
    const refusal =
      "Nothing was saved. Only the Owner can change the VAT settings (whether prices include VAT, and whether VAT is added automatically), the shop's currencies, and a region's currency and countries. Leave them as they are, or ask the Owner.";
    const region = screens.find(([s]) => s.startsWith("/settings/regions/"))![0];
    await page.route("**/admin/regions/reg_*", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({ status: 403, json: { type: "not_allowed", message: refusal } })
        : route.continue(),
    );
    await page.goto(`/app${region}/edit`, { waitUntil: "domcontentloaded" });
    const me = await ok<{ user: { id: string } }>(
      await (await staffApi("owner")).get("/admin/users/me"),
    );
    await page.evaluate(
      (id) => localStorage.setItem(`technova.admin.lang.${id}`, "bn"),
      me.user.id,
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
    await expect(page.getByText(/^কিছুই সেভ হয়নি। ভ্যাটের সেটিংস \(/)).toBeVisible();
  });
});

test.describe("on a phone", () => {
  test.use({ storageState: staffState("owner"), viewport: { width: 390, height: 844 } });

  test("Medusa's own confirm box still answers to a click and to the keyboard (issue 2499)", async ({
    page,
  }) => {
    const sent: string[] = [];
    await page.route(/\/admin\/products\/prod_[^/?]+(\?|$)/, (route) => {
      if (route.request().method() !== "DELETE") return route.fallback();
      sent.push("DELETE");
      return route.fulfill({ status: 400, json: { type: "not_allowed", message: "Played" } });
    });
    await page.goto(`/app/products/${product.id}`, { waitUntil: "domcontentloaded" });
    const ask = page.getByRole("alertdialog");
    const open = async () => {
      await page.locator("main").getByRole("button", { expanded: false }).first().click();
      await page.getByRole("menuitem", { name: "Delete" }).click();
      await expect(ask).toBeVisible();
    };
    await open();
    await page.keyboard.press("Escape");
    await expect(ask).toHaveCount(0);
    await open();
    await ask.getByRole("button", { name: "Cancel" }).click();
    await expect(ask).toHaveCount(0);
    expect(sent).toEqual([]);
    await open();
    await ask.getByRole("button", { name: "Delete" }).click();
    await expect(ask).toHaveCount(0);
    await expect.poll(() => sent.length).toBe(1);
    await open();
    await ask.getByRole("button", { name: "Delete" }).press("Enter");
    await expect(ask).toHaveCount(0);
    await expect.poll(() => sent.length).toBe(2);
  });
});
