import { expect, test, type Browser, type Page } from "@playwright/test";
import { createProduct, ok, staffApi } from "../../api.ts";
import { staffState } from "../../staff.ts";

// Medusa's own photo screens save the whole list. Two people at once: the second save is refused and
// says so, the first one's photo stays. One person's own changes never stand in the way (issue 2482).

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const photo = (name: string) => `https://example.invalid/${name}.png`;

async function product() {
  const owner = await staffApi("owner");
  const { id } = await createProduct(owner, {
    sku: `E2E-PHOTOS-${Date.now()}`,
    manageInventory: false,
  });
  await ok(
    await owner.post(`/admin/products/${id}`, {
      data: { images: ["a", "b", "c", "d"].map((n) => ({ url: photo(n) })), thumbnail: photo("a") },
    }),
  );
  /** The saved photos, by their file name. */
  const photos = async () => {
    const { product: now } = await ok<{ product: { images: { url: string }[] } }>(
      await owner.get(`/admin/products/${id}?fields=*images`),
    );
    return now.images.map((i) => /([a-z]+)\.png$/.exec(i.url)?.[1] ?? i.url).sort();
  };
  return { id, photos, owner };
}

async function open(browser: Browser, role: string, path: string): Promise<Page> {
  const page = await (await browser.newContext({ storageState: staffState(role) })).newPage();
  await page.goto(`/app/products/${path}`, { waitUntil: "domcontentloaded" });
  return page;
}
const choose = (page: Page, name: string) =>
  page
    .locator('input[type="file"]')
    .setInputFiles({ name: `${name}.png`, mimeType: "image/png", buffer: PNG });
const form = (page: Page) => page.getByRole("dialog");
const shown = (page: Page) => form(page).locator("img");
const save = (page: Page) => form(page).getByRole("button", { name: "Save" }).click();
const refused = (page: Page) =>
  page.getByText("Nothing was saved: this product's photos changed while this page was open.");

const refusedBn = (page: Page) =>
  page.getByText("কিছুই সেভ হয়নি: এই পেজ খোলা থাকার সময় পণ্যটির ছবি বদলে গেছে।");

/** The photo's own checkbox shows only under the mouse. */
async function tick(page: Page, name: string) {
  const tile = page.locator("div.group", { has: page.locator(`img[src="${photo(name)}"]`) }).last();
  // Again when the page moved under the mouse while it loaded.
  await expect(async () => {
    await tile.hover();
    await tile.getByRole("checkbox").click({ timeout: 1_000 });
  }).toPass();
}
/** To another product without loading the page, as the browser's Back and Forward do. */
async function goTo(page: Page, id: string) {
  await page.evaluate((to) => {
    history.pushState({}, "", `/app/products/${to}`);
    dispatchEvent(new PopStateEvent("popstate", { state: {} }));
  }, id);
  await expect(page.locator(`a[href="/app/products/${id}/media"]`).first()).toBeVisible();
}
async function confirmDelete(page: Page) {
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
}

test("two people: the second save is refused, and the first one's photo stays", async ({
  browser,
}) => {
  const { id, photos } = await product();
  const first = await open(browser, "manager", `${id}/media?view=edit`);
  const second = await open(browser, "owner", `${id}/media?view=edit`);
  // The notice comes in the language the person chose.
  await second.evaluate(async () => {
    const { user } = await (await fetch("/admin/users/me")).json();
    localStorage.setItem(`technova.admin.lang.${user.id}`, "bn");
  });
  await second.reload({ waitUntil: "domcontentloaded" });
  await expect(shown(first)).toHaveCount(4);
  await expect(shown(second)).toHaveCount(4);

  await choose(first, "first");
  await save(first);
  await expect(form(first)).toHaveCount(0);
  expect(await photos()).toEqual(["a", "b", "c", "d", "first"]);

  await choose(second, "second");
  await save(second);
  await expect(refusedBn(second)).toBeVisible();
  // The form stays open with what the person chose, and a second try is refused as well.
  await expect(shown(second)).toHaveCount(5);
  await save(second);
  await expect(refusedBn(second)).toBeVisible();
  expect(await photos()).toEqual(["a", "b", "c", "d", "first"]);

  // After loading the page again it is saved.
  await second.reload({ waitUntil: "domcontentloaded" });
  await expect(shown(second)).toHaveCount(5);
  await choose(second, "second");
  await save(second);
  await expect(form(second)).toHaveCount(0);
  expect(await photos()).toEqual(["a", "b", "c", "d", "first", "second"]);
});

test("two people: deleting a photo on the product page and in the gallery", async ({ browser }) => {
  const { id, photos, owner } = await product();
  const page = await open(browser, "owner", id);
  const gallery = await open(browser, "owner", `${id}/media`);
  await expect(page.locator(`img[src="${photo("d")}"]`).first()).toBeVisible();
  await expect(shown(gallery)).toHaveCount(5); // the large one, and the row below it

  const { product: now } = await ok<{ product: { images: { id: string; url: string }[] } }>(
    await owner.get(`/admin/products/${id}?fields=*images`),
  );
  await ok(
    await owner.post(`/admin/products/${id}`, {
      data: { images: [...now.images.map(({ id, url }) => ({ id, url })), { url: photo("e") }] },
    }),
  );

  await tick(page, "b");
  await page.getByRole("button", { name: /^Delete/ }).click();
  await confirmDelete(page);
  await expect(refused(page)).toBeVisible();

  await form(gallery).getByRole("button", { name: "Delete current image" }).click();
  await confirmDelete(gallery);
  await expect(refused(gallery)).toBeVisible();
  expect(await photos()).toEqual(["a", "b", "c", "d", "e"]);
});

test("one person: several changes after each other are all saved, without a reload", async ({
  browser,
}) => {
  const { id, photos, owner } = await product();
  const page = await open(browser, "owner", `${id}/media?view=edit`);
  await expect(shown(page)).toHaveCount(4);
  await choose(page, "one");
  // Something else of the product is saved meanwhile: no reason to refuse photos.
  await ok(await owner.post(`/admin/products/${id}`, { data: { subtitle: "Changed" } }));
  await save(page);
  await expect(form(page)).toHaveCount(0);

  // On the product page, then at once in the form and in the gallery.
  await tick(page, "b");
  await page.getByRole("button", { name: /^Delete/ }).click();
  await confirmDelete(page);
  await expect(page.locator(`img[src="${photo("b")}"]`)).toHaveCount(0);

  for (const name of ["two", "three"]) {
    await page
      .locator("div.divide-y", { has: page.getByRole("heading", { name: "Media", exact: true }) })
      .last()
      .getByRole("button")
      .first()
      .click();
    await page.getByRole("menuitem", { name: /Edit/ }).click();
    await expect(shown(page)).toHaveCount(name === "two" ? 4 : 5);
    await choose(page, name);
    await save(page);
    await expect(form(page)).toHaveCount(0);
  }
  await page
    .locator(`img[src="${photo("c")}"]`)
    .first()
    .click();
  await expect(shown(page)).toHaveCount(7);
  await form(page).getByRole("button", { name: "Delete current image" }).click();
  await confirmDelete(page);
  await expect(shown(page)).toHaveCount(6);
  await form(page).getByRole("link", { name: "Edit" }).click();
  await choose(page, "four");
  await save(page);
  await expect(form(page)).toHaveCount(0);

  await expect(refused(page)).toHaveCount(0);
  expect(await photos()).toEqual(["a", "d", "four", "one", "three", "two"]);
});

/** Every save and every read of this product takes a second: time for a second click. */
async function slow(page: Page, id: string) {
  const saves: number[] = [];
  await page.route(
    (url) => url.pathname === `/admin/products/${id}`,
    async (route) => {
      await new Promise((r) => setTimeout(r, 1_000));
      await route.continue();
    },
  );
  page.on("response", (r) => {
    if (r.request().method() === "POST" && new URL(r.url()).pathname === `/admin/products/${id}`) {
      saves.push(r.status());
    }
  });
  return saves;
}

test("one fast person: a second delete waits until the product is read again", async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const { id, photos } = await product();
  const page = await open(browser, "owner", `${id}/media`);
  await expect(shown(page)).toHaveCount(5);
  const saves = await slow(page, id);

  const remove = form(page).getByRole("button", { name: "Delete current image" });
  await remove.click();
  await confirmDelete(page);
  await expect(remove).toBeDisabled();
  await remove.click(); // as soon as it can be pressed
  await confirmDelete(page);
  await expect(remove).toBeDisabled();

  // To the form at once: it opens with what the running delete leaves.
  await form(page).getByRole("link", { name: "Edit" }).click();
  await expect(form(page).getByText("Loading")).toBeVisible();
  await expect(form(page).getByRole("button", { name: "Close" })).toBeVisible();
  await expect(shown(page)).toHaveCount(2);
  await choose(page, "new");
  // Ctrl+Enter twice is one save.
  await form(page)
    .getByRole("button", { name: /Upload images/ })
    .focus();
  await page.keyboard.press("Control+Enter");
  await page.keyboard.press("Control+Enter");
  await expect(form(page)).toHaveCount(0, { timeout: 15_000 });
  expect(saves).toEqual([200, 200, 200]);

  // On the product page, the shortcut pressed again and again: one question, one save at a time.
  await tick(page, "c");
  for (let i = 0; i < 3; i++) await page.keyboard.press("d");
  await expect(page.getByRole("alertdialog")).toHaveCount(1);
  await confirmDelete(page);
  await page.keyboard.press("d");
  await expect(page.locator(`img[src="${photo("c")}"]`)).toHaveCount(0);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);

  await expect(refused(page)).toHaveCount(0);
  expect(saves).toEqual([200, 200, 200, 200]);
  expect(await photos()).toEqual(["d", "new"]);
});

test("a photo ticked while a delete runs stays ticked", async ({ browser }) => {
  const { id, photos } = await product();
  const page = await open(browser, "owner", id);
  const saves = await slow(page, id);
  const remove = page.getByRole("button", { name: /^Delete/ });
  const gone = (name: string) =>
    expect(page.locator(`img[src="${photo(name)}"]`)).toHaveCount(0, { timeout: 15_000 });

  await tick(page, "b");
  await remove.click();
  await confirmDelete(page);
  await tick(page, "c");
  await expect(page.getByText("2 selected")).toBeVisible();
  await expect(remove).toBeDisabled(); // says that it waits
  await gone("b");
  await expect(page.getByText("1 selected")).toBeVisible();

  await expect(remove).toBeEnabled();
  await remove.click();
  await expect(page.getByRole("alertdialog")).toContainText("delete 1 image.");
  await confirmDelete(page);
  await gone("c");
  // Nothing is ticked any more: nothing to ask.
  for (let i = 0; i < 3; i++) await page.keyboard.press("d");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(refused(page)).toHaveCount(0);
  expect(saves).toEqual([200, 200]);
  expect(await photos()).toEqual(["a", "d"]);
});

test("a save that hangs on one product does not stand in the way on the next", async ({
  browser,
}) => {
  const one = await product();
  const two = await product();
  const page = await open(browser, "owner", one.id);
  let release = () => {};
  const hanging = new Promise<void>((r) => (release = r));
  await page.route(
    (url) => url.pathname === `/admin/products/${one.id}`,
    async (route) => {
      if (route.request().method() === "POST") await hanging;
      await route.continue();
    },
  );
  const remove = page.getByRole("button", { name: /^Delete/ });
  await tick(page, "b");
  await remove.click();
  await confirmDelete(page);
  await expect(remove).toBeDisabled();

  await goTo(page, two.id);
  // The ticks of the first product stayed there.
  await expect(page.getByText("1 selected")).toHaveCount(0);
  await tick(page, "b");
  await remove.click();
  await confirmDelete(page);
  await expect(page.locator(`img[src="${photo("b")}"]`)).toHaveCount(0);
  expect(await two.photos()).toEqual(["a", "c", "d"]);

  // The first save ends now: what is ticked here stays ticked.
  await tick(page, "c");
  expect(await one.photos()).toEqual(["a", "b", "c", "d"]);
  release();
  await expect.poll(one.photos).toEqual(["a", "c", "d"]);
  await page.waitForTimeout(500);
  await expect(page.getByText("1 selected")).toBeVisible();
  await expect(refused(page)).toHaveCount(0);
});

test("a delete that fails after going to the next product still says so", async ({ browser }) => {
  const one = await product();
  const two = await product();
  const page = await open(browser, "owner", one.id);
  let release = () => {};
  const hanging = new Promise<void>((r) => (release = r));
  await page.route(
    (url) => url.pathname === `/admin/products/${one.id}`,
    async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await hanging;
      await route.fulfill({ status: 403, json: { message: "Not now" } });
    },
  );
  await tick(page, "b");
  await page.getByRole("button", { name: /^Delete/ }).click();
  await confirmDelete(page);
  await goTo(page, two.id);
  release();
  await expect(page.getByText("Not now")).toBeVisible();
});

test("a save that cannot be made says so, and can be tried again", async ({ browser }) => {
  const { id, photos } = await product();
  const page = await open(browser, "owner", `${id}/media`);
  await expect(shown(page)).toHaveCount(5);
  const down = (times: number) =>
    page.route(
      (url) => url.pathname === `/admin/products/${id}`,
      (route) => route.fulfill({ status: 403, json: { message: "Not now" } }),
      { times },
    );

  await down(1);
  const remove = form(page).getByRole("button", { name: "Delete current image" });
  await remove.click();
  await confirmDelete(page);
  await expect(page.getByText("Not now")).toBeVisible();
  await expect(remove).toBeEnabled();

  await form(page).getByRole("link", { name: "Edit" }).click();
  await expect(shown(page)).toHaveCount(4);
  await choose(page, "new");
  await page.route("**/admin/uploads*", (r) => r.fulfill({ status: 503, json: {} }), { times: 1 });
  await save(page);
  await expect(form(page).getByRole("button", { name: "Save" })).toBeEnabled();
  await down(1);
  await save(page);
  await expect(page.getByText("Not now")).toBeVisible();
  await save(page);
  await expect(form(page)).toHaveCount(0);
  expect(await photos()).toEqual(["a", "b", "c", "d", "new"]);
});

test("a notice about photos leaves one about a price, and Medusa's own text goes", async ({
  browser,
}) => {
  const { id } = await product();
  const page = await open(browser, "owner", id);
  await page.route("**/admin/variants/*/shop-price", (r) =>
    r.fulfill({
      status: 409,
      json: {
        message:
          "Nothing was saved. One of these prices is in this save twice. Load the page again.",
      },
    }),
  );
  await page.route(
    (url) => url.pathname === `/admin/products/${id}`,
    (route) =>
      route.request().method() === "POST"
        ? route.fulfill({
            status: 409,
            json: {
              message:
                "This product changed while you were editing. Load it again, check and save again.",
            },
          })
        : route.continue(),
  );
  await page.getByLabel("New price (whole taka)").fill("6000");
  await page.getByRole("button", { name: "Save price" }).click();
  const price = page.getByText("One of these prices is in this save twice").last();
  await expect(price).toBeVisible();
  await tick(page, "b");
  await page.getByRole("button", { name: /^Delete/ }).click();
  await confirmDelete(page);
  await expect(refused(page)).toBeVisible();
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(2);
  await expect(page.getByText("This product changed while you were editing")).toHaveCount(0);
});
