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
  await tile.hover();
  await tile.getByRole("checkbox").click();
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
