import { expect, test, type Page } from "@playwright/test";

// Issue 2315: the product's photos, on the fake API (e2e/fake-medusa.mjs).
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const id = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2P";
const path = `/admin/products/${id}`;
const photo = (name: string) => `${fake}/fake/${name}.png`;
const editor = {
  role: "manager",
  permissions: ["catalogue.view", "catalogue.edit", "media.view", "media.edit"],
  hidden_menu: [],
};
const writer = {
  role: "writer",
  permissions: ["catalogue.view", "catalogue.edit_content"],
  hidden_menu: [],
};
const viewer = { role: "support", permissions: ["catalogue.view", "media.view"], hidden_menu: [] };
// A 1×1 PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const png = (name: string) => ({ name, mimeType: "image/png", buffer: PNG });

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

async function fakePost(route: string, body: unknown = {}) {
  await fetch(`${fake}${route}`, { method: "POST", body: JSON.stringify(body) });
}

async function posted(route = path): Promise<unknown> {
  return (await fetch(`${fake}/fake/body?path=${route}`)).json();
}

async function requests(): Promise<string[]> {
  const log = (await (await fetch(`${fake}/log`)).json()) as string[];
  return log.filter((l) => !l.startsWith("GET /fake") && !l.startsWith("POST /fake"));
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
  await expect(photos(page).getByRole("heading", { name: "Photos" })).toBeVisible();
}

const photos = (page: Page) => page.getByRole("region", { name: "Photos" });
const tiles = (page: Page) => photos(page).getByRole("img", { name: /^Photo \d of \d$/ });

async function srcs(page: Page): Promise<string[]> {
  await expect(tiles(page).first()).toBeVisible();
  return tiles(page).evaluateAll((imgs) => imgs.map((i) => (i as HTMLImageElement).src));
}

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("the photos show in order; the first is the main photo", async ({ page }) => {
  await open(page);
  await expect(tiles(page)).toHaveCount(2);
  expect(await srcs(page)).toEqual([photo("photo"), photo("photo-back")]);
  await expect(photos(page).getByText("Main photo")).toHaveCount(1);
  await expect(photos(page).getByRole("listitem").first()).toContainText("Main photo");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await shot(page, "photos-1440");
  await page.setViewportSize({ width: 1280, height: 900 });
  await shot(page, "photos-1280");
  await page.setViewportSize({ width: 768, height: 1024 });
  await shot(page, "photos-tablet-768");
});

test("reorder by keyboard, then save once: ranks and the main photo follow", async ({ page }) => {
  await open(page);
  const card = photos(page);
  await expect(card.getByRole("button", { name: "Move photo 1 left" })).toBeDisabled();
  await expect(card.getByRole("button", { name: "Move photo 2 right" })).toBeDisabled();
  await card.getByRole("button", { name: "Move photo 2 left" }).focus();
  await page.keyboard.press("Enter");
  expect(await srcs(page)).toEqual([photo("photo-back"), photo("photo")]);
  // Adding waits until the order is saved or undone.
  await expect(card.getByRole("button", { name: "+ Drop or choose photos" })).toBeDisabled();
  await expect(card.getByText("Save or undo the new order before adding photos.")).toBeVisible();
  expect((await requests()).filter((l) => l.startsWith("POST"))).toEqual([]);

  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect(await posted()).toEqual({
    images: [
      { id: "img_02", url: photo("photo-back") },
      { id: "img_01", url: photo("photo") },
    ],
    thumbnail: photo("photo-back"),
    additional_data: { expected_updated_at: "2026-12-30T10:00:00.000Z" },
  });
  expect((await requests()).filter((l) => l.startsWith("POST"))).toEqual([`POST ${path}`]);
  // Saved: the strip's Save goes until the next change, and the new first photo is the main one.
  await expect(card.getByRole("button", { name: "Save" })).toHaveCount(0);
  await expect(photos(page).getByRole("listitem").first()).toContainText("Main photo");
});

test("reorder by drag", async ({ page }) => {
  await open(page);
  const items = photos(page).getByRole("listitem");
  await items.nth(1).dragTo(items.nth(0));
  expect(await srcs(page)).toEqual([photo("photo-back"), photo("photo")]);
  await photos(page).getByRole("button", { name: "Undo changes" }).click();
  expect(await srcs(page)).toEqual([photo("photo"), photo("photo-back")]);
});

test("remove asks first, and the file stays in the library", async ({ page }) => {
  await open(page);
  const card = photos(page);
  await card.getByRole("button", { name: "Remove photo 1" }).click();
  const dialog = page.getByRole("dialog", { name: "Remove this photo?" });
  await expect(dialog).toContainText("The file stays in the Media library.");
  await shot(page, "photos-remove-confirm");
  await dialog.getByRole("button", { name: "Keep it" }).click();
  await expect(tiles(page)).toHaveCount(2);

  await card.getByRole("button", { name: "Remove photo 1" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await expect(tiles(page)).toHaveCount(1);
  // Focus goes to the photo now in its place.
  await expect(card.getByRole("button", { name: "Remove photo 1" })).toBeFocused();
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect(await posted()).toMatchObject({
    images: [{ id: "img_02", url: photo("photo-back") }],
    thumbnail: photo("photo-back"),
  });
  // Only the product changed: nothing was deleted from storage or the library.
  expect((await requests()).filter((l) => !l.startsWith("GET"))).toEqual([`POST ${path}`]);
});

test("upload by choosing files: each goes last, with the product saved after it", async ({
  page,
}) => {
  await open(page);
  const chooser = page.waitForEvent("filechooser");
  await photos(page).getByRole("button", { name: "+ Drop or choose photos" }).click();
  await (await chooser).setFiles([png("front.png"), png("side.png")]);
  await expect(tiles(page)).toHaveCount(4);
  await expect(photos(page).getByRole("status").filter({ hasText: "Photo added." })).toBeVisible();
  expect(await srcs(page)).toEqual([
    photo("photo"),
    photo("photo-back"),
    photo("upload-1"),
    photo("upload-2"),
  ]);
  expect(await posted()).toEqual({
    images: [
      { id: "img_01", url: photo("photo") },
      { id: "img_02", url: photo("photo-back") },
      { id: expect.stringMatching(/^img_new_2_/), url: photo("upload-1") },
      { url: photo("upload-2") },
    ],
    additional_data: { expected_updated_at: "2026-12-30T10:01:00.000Z" },
  });
  const uploads = await (await fetch(`${fake}/fake/headers?path=/admin/uploads`)).json();
  expect(uploads["content-type"]).toMatch(/^multipart\/form-data; boundary=/);
});

test("files we do not take are refused before upload, with the reason", async ({ page }) => {
  await open(page);
  const chooser = page.waitForEvent("filechooser");
  await photos(page).getByRole("button", { name: "+ Drop or choose photos" }).click();
  await (
    await chooser
  ).setFiles([
    { name: "notes.svg", mimeType: "image/svg+xml", buffer: Buffer.from("<svg/>") },
    { name: "huge.png", mimeType: "image/png", buffer: Buffer.alloc(5 * 1024 * 1024 + 1) },
  ]);
  const card = photos(page);
  await expect(
    card.getByText("Not a photo we take: use JPEG, PNG, WebP, AVIF or GIF."),
  ).toBeVisible();
  await expect(card.getByText("Too big: at most 5 MB.")).toBeVisible();
  // No preview of a refused file: it may not be an image at all.
  await expect(photos(page).locator('img[src^="blob:"]')).toHaveCount(0);
  // Nothing to retry: it would be refused again.
  await expect(card.getByRole("button", { name: "Retry" })).toHaveCount(0);
  await shot(page, "photos-refused");
  expect((await requests()).filter((l) => l.startsWith("POST"))).toEqual([]);
  await card.getByRole("button", { name: "Dismiss" }).first().click();
  await expect(card.getByText("Not a photo we take", { exact: false })).toHaveCount(0);
});

test("a failed upload says why and can be retried", async ({ page }) => {
  await open(page);
  await fakePost("/fake/answer", { method: "POST", path: "/admin/uploads", status: 503, body: {} });
  const chooser = page.waitForEvent("filechooser");
  await photos(page).getByRole("button", { name: "+ Drop or choose photos" }).click();
  await (await chooser).setFiles([png("front.png")]);
  const card = photos(page);
  await expect(
    card.getByText("The shop's server does not answer. Try again in a moment."),
  ).toBeVisible();
  await shot(page, "photos-upload-failed");
  await card.getByRole("button", { name: "Retry" }).click();
  await expect(tiles(page)).toHaveCount(3);
  await expect(card.getByRole("button", { name: "Retry" })).toHaveCount(0);
});

test("a file the API finds is no image is refused with the same reason", async ({ page }) => {
  await open(page);
  await fakePost("/fake/answer", { method: "POST", path: "/admin/uploads", status: 400, body: {} });
  const chooser = page.waitForEvent("filechooser");
  await photos(page).getByRole("button", { name: "+ Drop or choose photos" }).click();
  await (await chooser).setFiles([png("renamed.png")]);
  await expect(
    photos(page).getByText("Not a photo we take: use JPEG, PNG, WebP, AVIF or GIF."),
  ).toBeVisible();
});

test("a file over the API's own limit: the text names that limit, and there is no Retry (issue 2337)", async ({
  page,
}) => {
  await open(page);
  await fakePost("/fake/answer", {
    method: "POST",
    path: "/admin/uploads",
    status: 413,
    body: { code: "file_too_large", max_bytes: 3 * 1024 * 1024, message: "Too large." },
  });
  await upload(page, "big.png");
  const card = photos(page);
  await expect(card.getByText("Too big: at most 3 MB.")).toBeVisible();
  await expect(card.getByRole("button", { name: "Retry" })).toHaveCount(0);
  await card.getByRole("button", { name: "Dismiss" }).click();
  await expect(card.getByText("Too big", { exact: false })).toHaveCount(0);

  // A 413 that does not name a limit: the panel's own.
  await fakePost("/fake/answer", {
    method: "POST",
    path: "/admin/uploads",
    status: 413,
    body: { error: "size" },
  });
  await upload(page, "big.png");
  await expect(card.getByText("Too big: at most 5 MB.")).toBeVisible();
  await expect(card.getByRole("button", { name: "Retry" })).toHaveCount(0);
});

test("upload shows its progress", async ({ page }) => {
  await open(page);
  await fakePost("/fake/answer", {
    method: "POST",
    path: "/admin/uploads",
    status: 200,
    delayMs: 1500,
    body: { files: [{ id: "file_9", url: photo("upload-9") }] },
  });
  const chooser = page.waitForEvent("filechooser");
  await photos(page).getByRole("button", { name: "+ Drop or choose photos" }).click();
  await (await chooser).setFiles([png("slow.png")]);
  const bar = photos(page).getByRole("progressbar", { name: "Upload of slow.png" });
  await expect(bar).toBeVisible();
  // The preview is the chosen file itself (a blob: URL, which the panel's img-src allows).
  await expect(photos(page).locator('img[src^="blob:"]')).toHaveCount(1);
  // While it runs the order is not changed.
  await expect(photos(page).getByRole("button", { name: "Move photo 2 left" })).toBeDisabled();
  // Nor is a library photo added: the upload saves the photos as they were.
  await expect(photos(page).getByRole("button", { name: "Pick from library" })).toBeDisabled();
  await shot(page, "photos-uploading");
  await expect(tiles(page)).toHaveCount(3);
});

test("drop files on + Drop", async ({ page }) => {
  await open(page);
  const target = photos(page).getByRole("button", { name: "+ Drop or choose photos" });
  const data = await page.evaluateHandle((b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], "dropped.png", { type: "image/png" }));
    return dt;
  }, PNG.toString("base64"));
  await target.dispatchEvent("dragover", { dataTransfer: data });
  await target.dispatchEvent("drop", { dataTransfer: data });
  await expect(tiles(page)).toHaveCount(3);
});

test("pick from the library: search, tick, add", async ({ page }) => {
  await open(page);
  await photos(page).getByRole("button", { name: "Pick from library" }).click();
  const dialog = page.getByRole("dialog", { name: "Pick from library" });
  // The photo the product already has is marked and cannot be picked again.
  await expect(dialog.getByRole("checkbox", { name: /dome-front\.png/ })).toBeDisabled();
  await expect(dialog.getByText("On this product")).toBeVisible();
  await shot(page, "photos-library");
  await dialog.getByLabel("Search name, tag or product").fill("side");
  await expect(dialog.getByRole("checkbox")).toHaveCount(1);
  await dialog.getByRole("checkbox", { name: "dome-side.png" }).check();
  await expect(dialog.getByText("1 chosen")).toBeVisible();
  await dialog.getByRole("button", { name: "Add to this product" }).click();
  await expect(dialog).toBeHidden();
  await expect(photos(page).getByText("1 photo added.")).toBeVisible();
  expect(await posted("/admin/media/attach")).toEqual({
    product_id: id,
    media_ids: ["med_01JG3Z8Q4W5E6R7T8Y9W0V1A22"],
  });
  await expect(tiles(page)).toHaveCount(3);

  // The screen read the product again: the next save of another card is not "changed meanwhile".
  const status = page.getByRole("region", { name: "Status" });
  await status.getByRole("radio", { name: "Published" }).check();
  await status.getByRole("button", { name: "Save" }).click();
  await expect(status.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
});

test("library: changed meanwhile, nothing is attached", async ({ page }) => {
  await open(page);
  await photos(page).getByRole("button", { name: "Pick from library" }).click();
  const dialog = page.getByRole("dialog", { name: "Pick from library" });
  await dialog.getByRole("checkbox", { name: "dome-box.png" }).check();
  await fakePost("/fake/product/touch");
  await dialog.getByRole("button", { name: "Add to this product" }).click();
  await expect(dialog.getByText("Someone else changed this meanwhile")).toBeVisible();
  expect(await requests()).not.toContain("POST /admin/media/attach");
});

test("library: Load again reads the product, keeps the window and the choice, then adds (issue 2450)", async ({
  page,
}) => {
  await open(page);
  // Typed in another card before: it stays, and its save does not write over the other change.
  const seo = page.getByRole("region", { name: "Search appearance (SEO)" });
  await seo.getByLabel("Search title (English)").fill("Typed before");
  await photos(page).getByRole("button", { name: "Pick from library" }).click();
  const dialog = page.getByRole("dialog", { name: "Pick from library" });
  await dialog.getByRole("checkbox", { name: "dome-box.png" }).check();
  // Someone else adds a photo and changes the name.
  await fakePost("/fake/product/touch");
  const theirs = await fetch(`${fake}/admin/media/attach`, {
    method: "POST",
    headers: { authorization: `Bearer ${token({})}` },
    body: JSON.stringify({ product_id: id, media_ids: ["med_01JG3Z8Q4W5E6R7T8Y9W0V1A22"] }),
  });
  expect(theirs.status).toBe(200);
  const add = dialog.getByRole("button", { name: "Add to this product" });
  await add.click();
  const again = dialog.getByRole("button", { name: "Load again" });
  await expect(again).toBeVisible();
  await shot(page, "photos-library-conflict");

  // It cannot be read: the window says so and stays.
  await fakePost("/fake/answer", { method: "GET", path, status: 503, body: {} });
  await again.click();
  await expect(dialog.getByText("The shop's server does not answer")).toBeVisible();

  await again.click();
  await expect(again).toHaveCount(0);
  await expect(add).toBeFocused();
  await expect(dialog.getByText("Loaded again.", { exact: false })).toBeVisible();
  await expect(dialog.getByRole("checkbox", { name: "dome-box.png" })).toBeChecked();
  // Their photo is on the product now.
  await expect(dialog.getByRole("checkbox", { name: "dome-side.png" })).toBeDisabled();
  await add.click();
  await expect(dialog).toBeHidden();
  await expect(tiles(page)).toHaveCount(4);

  // The name is theirs, without a reload of the page; the other card kept its text, and is stopped.
  await expect(page.getByRole("region", { name: "Basics" }).getByLabel("Name")).toHaveValue(
    /\(changed\)$/,
  );
  await expect(seo.getByLabel("Search title (English)")).toHaveValue("Typed before");
  await seo.getByRole("button", { name: "Save" }).click();
  await expect(seo.getByText("Someone else changed this meanwhile")).toBeVisible();
});

test("library: Load again keeps what was typed in Basics, and its save stops (issue 2450)", async ({
  page,
}) => {
  await open(page);
  const basics = page.getByRole("region", { name: "Basics" });
  await basics.getByLabel("Name").fill("Typed name");
  await photos(page).getByRole("button", { name: "Pick from library" }).click();
  const dialog = page.getByRole("dialog", { name: "Pick from library" });
  await dialog.getByRole("checkbox", { name: "dome-box.png" }).check();
  await fakePost("/fake/product/touch");
  const add = dialog.getByRole("button", { name: "Add to this product" });
  await add.click();
  await dialog.getByRole("button", { name: "Load again" }).click();
  await expect(dialog.getByText("Loaded again.", { exact: false })).toBeVisible();
  await add.click();
  await expect(tiles(page)).toHaveCount(3);
  await expect(basics.getByLabel("Name")).toHaveValue("Typed name");
  await basics.getByRole("button", { name: "Save", exact: true }).click();
  await expect(basics.getByText("Someone else changed this meanwhile")).toBeVisible();
  expect(await requests()).not.toContain(`POST ${path}`);
});

test("no photo: the placeholder; the first photo reminds about “No real photo yet”", async ({
  page,
}) => {
  await fakePost("/fake/product/no-photos");
  await open(page);
  const card = photos(page);
  await expect(card.getByText("No photos yet")).toBeVisible();
  await expect(tiles(page)).toHaveCount(0);
  await shot(page, "photos-empty");
  const chooser = page.waitForEvent("filechooser");
  await card.getByRole("button", { name: "+ Drop or choose photos" }).click();
  await (await chooser).setFiles([png("first.png")]);
  await expect(tiles(page)).toHaveCount(1);
  expect(await posted()).toMatchObject({
    images: [{ url: photo("upload-1") }],
    thumbnail: photo("upload-1"),
  });
  await expect(card.getByText("Switch off “No real photo yet”?")).toBeVisible();
  await shot(page, "photos-needs-photo");
  await card.getByRole("button", { name: "Switch it off" }).click();
  await expect(
    card.getByText("“No real photo yet” is off: the shop shows the photos."),
  ).toBeVisible();
  expect(await posted(`${path}/details`)).toEqual({ needs_photo: false });
  await expect(card.getByText("Switch off “No real photo yet”?")).toHaveCount(0);
});

test("without a photo right: read-only photos", async ({ page }) => {
  await open(page, viewer);
  const card = photos(page);
  await expect(tiles(page)).toHaveCount(2);
  await expect(card.getByRole("button")).toHaveCount(0);
  await shot(page, "photos-read-only");
});

test("a content role edits photos but cannot pick from the library without media.edit", async ({
  page,
}) => {
  await open(page, writer);
  const card = photos(page);
  await expect(card.getByRole("button", { name: "+ Drop or choose photos" })).toBeEnabled();
  await expect(card.getByRole("button", { name: "Move photo 2 left" })).toBeEnabled();
  await expect(card.getByRole("button", { name: "Pick from library" })).toHaveCount(0);
  await card.getByRole("button", { name: "Move photo 2 left" }).click();
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect(await posted()).toEqual({
    images: [
      { id: "img_02", url: photo("photo-back") },
      { id: "img_01", url: photo("photo") },
    ],
    thumbnail: photo("photo-back"),
    additional_data: { expected_updated_at: "2026-12-30T10:00:00.000Z" },
  });
});

test("removing photo 3 keeps the thumbnail, the importer's smaller copy", async ({ page }) => {
  await open(page);
  const card = photos(page);
  const chooser = page.waitForEvent("filechooser");
  await card.getByRole("button", { name: "+ Drop or choose photos" }).click();
  await (await chooser).setFiles([png("third.png")]);
  await expect(tiles(page)).toHaveCount(3);
  await card.getByRole("button", { name: "Remove photo 3" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  // The last photo went: focus on the one before it.
  await expect(card.getByRole("button", { name: "Remove photo 2" })).toBeFocused();
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect(await posted()).not.toHaveProperty("thumbnail");
  const state = (await (await fetch(`${fake}/fake/state`)).json()) as { thumbnail: string };
  expect(state.thumbnail).toBe(photo("photo-400"));
});

test("changed meanwhile while adding: Retry reads the product again and adds it", async ({
  page,
}) => {
  await open(page);
  await fakePost("/fake/product/touch");
  const chooser = page.waitForEvent("filechooser");
  await photos(page).getByRole("button", { name: "+ Drop or choose photos" }).click();
  await (await chooser).setFiles([png("late.png")]);
  const card = photos(page);
  await expect(
    card.getByText(
      "This product was changed meanwhile. Press Retry: it loads the product again and adds the photo.",
    ),
  ).toBeVisible();
  await card.getByRole("button", { name: "Retry" }).click();
  await expect(tiles(page)).toHaveCount(3);
  // Stored once: the retry only added it to the product.
  const uploads = (await requests()).filter((l) => l === "POST /admin/uploads");
  expect(uploads).toHaveLength(1);
});

test("Retry after a conflict never lets typed text write over the other change (issue 2450)", async ({
  page,
}) => {
  await open(page);
  const card = photos(page);
  const basics = page.getByRole("region", { name: "Basics" });
  const choose = async (name: string) => {
    const chooser = page.waitForEvent("filechooser");
    await card.getByRole("button", { name: "+ Drop or choose photos" }).click();
    await (await chooser).setFiles([png(name)]);
  };
  await basics.getByLabel("Name").fill("My name");
  // Someone else changes the name.
  await fakePost("/fake/product/touch");
  await choose("late.png");
  await card.getByRole("button", { name: "Retry" }).click();
  await expect(tiles(page)).toHaveCount(3);
  // The next photo is not held up by the text that waits.
  await choose("next.png");
  await expect(tiles(page)).toHaveCount(4);

  await expect(basics.getByLabel("Name")).toHaveValue("My name");
  await basics.getByRole("button", { name: "Save", exact: true }).click();
  await expect(basics.getByText("Someone else changed this meanwhile")).toBeVisible();
  const state = (await (await fetch(`${fake}/fake/state`)).json()) as { title: string };
  expect(state.title).toMatch(/\(changed\)$/);
  await basics.getByRole("button", { name: "Load again" }).click();
  await expect(basics.getByLabel("Name")).toHaveValue(/\(changed\)$/);
});

test("a refused product save after the upload is not called a wrong file", async ({ page }) => {
  await open(page);
  await fakePost("/fake/answer", { method: "POST", path, status: 400, body: {} });
  const chooser = page.waitForEvent("filechooser");
  await photos(page).getByRole("button", { name: "+ Drop or choose photos" }).click();
  await (await chooser).setFiles([png("fine.png")]);
  const card = photos(page);
  await expect(card.getByText("It could not be added.", { exact: false })).toBeVisible();
  await expect(card.getByText("Not a photo we take", { exact: false })).toHaveCount(0);
  await card.getByRole("button", { name: "Retry" }).click();
  await expect(tiles(page)).toHaveCount(3);
});

test("Undo, then an upload: the new photo stays and there is nothing to save", async ({ page }) => {
  // Review of PR 2409: a kept copy of the old order made "Save photos" remove the new photo.
  await open(page);
  const items = photos(page).getByRole("listitem");
  await items.nth(1).dragTo(items.nth(0));
  await photos(page).getByRole("button", { name: "Undo changes" }).click();
  const chooser = page.waitForEvent("filechooser");
  await photos(page).getByRole("button", { name: "+ Drop or choose photos" }).click();
  await (await chooser).setFiles([png("front.png")]);
  await expect(tiles(page)).toHaveCount(3);
  await expect(photos(page).getByRole("button", { name: "Save photos" })).toHaveCount(0);
  expect(await srcs(page)).toEqual([photo("photo"), photo("photo-back"), photo("upload-1")]);
});

/** A colleague adds "dome-side.png" from the library, as another staff member's own request. */
async function colleagueAdds() {
  const answer = await fetch(`${fake}/admin/media/attach`, {
    method: "POST",
    headers: { authorization: `Bearer ${token({})}` },
    body: JSON.stringify({ product_id: id, media_ids: ["med_01JG3Z8Q4W5E6R7T8Y9W0V1A22"] }),
  });
  expect(answer.status).toBe(200);
}

/** The photos the product has on the server. */
async function stored(): Promise<string[]> {
  const state = (await (await fetch(`${fake}/fake/state`)).json()) as { images: { url: string }[] };
  return state.images.map((i) => i.url);
}

async function upload(page: Page, name: string) {
  const chooser = page.waitForEvent("filechooser");
  await photos(page).getByRole("button", { name: "+ Drop or choose photos" }).click();
  await (await chooser).setFiles([png(name)]);
}

const SEO_ROUTE = (url: URL) => url.pathname.endsWith(`${path}/seo`);
/** Reads and saves of the product itself. */
const PRODUCT_ROUTE = (url: URL) => url.pathname.endsWith(path);

/** Changes the search title and presses Save there: a write to one of the product's own routes. */
async function saveSeo(page: Page) {
  const seo = page.getByRole("region", { name: "Search appearance (SEO)" });
  await seo.getByLabel("Search title (English)").fill("New title");
  await seo.getByRole("button", { name: "Save" }).click();
  return seo;
}

test("a content role: a photo added at the same moment is not lost (issue 2450)", async ({
  page,
}) => {
  await open(page, writer);
  // The colleague's photo lands after this screen's check, just before its write.
  let first = true;
  await page.route(PRODUCT_ROUTE, async (route) => {
    if (route.request().method() === "POST" && first) {
      first = false;
      await colleagueAdds();
    }
    await route.continue();
  });
  await upload(page, "mine.png");
  await expect(photos(page).getByText("This product was changed meanwhile.")).toBeVisible();
  const before = await stored();
  expect(before).toHaveLength(3);
  await photos(page).getByRole("button", { name: "Retry" }).click();
  await expect(tiles(page)).toHaveCount(4);
  expect(await stored()).toEqual([...before, photo("upload-1")]);
});

test("a photo added while an upload waits for another save is not lost (issue 2450)", async ({
  page,
}) => {
  await open(page);
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await page.route(SEO_ROUTE, async (route) => {
    await held;
    await route.continue();
  });
  const seo = await saveSeo(page);
  await upload(page, "mine.png");
  await expect(photos(page).getByText("Adding to the product…")).toBeVisible();
  // Time for a read of the photos made before the wait, if there is one.
  await page.waitForTimeout(300);
  await colleagueAdds();
  const before = await stored();
  expect(before).toHaveLength(3);
  release();
  await expect(seo.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  await expect(tiles(page)).toHaveCount(4);
  expect(await stored()).toEqual([...before, photo("upload-1")]);
});

test("a new order never removes a photo this strip has not shown (issue 2450)", async ({
  page,
}) => {
  await open(page);
  const card = photos(page);
  await card.getByRole("button", { name: "Move photo 2 left" }).click();
  // The colleague's photo lands between another card's write and its read of the product.
  let written = false;
  await page.route(SEO_ROUTE, (route) => {
    written = true;
    return route.continue();
  });
  await page.route(PRODUCT_ROUTE, async (route) => {
    if (written) {
      written = false;
      await colleagueAdds();
    }
    await route.continue();
  });
  const seo = await saveSeo(page);
  await expect(seo.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  const before = await stored();
  expect(before).toHaveLength(3);
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByText("Someone else changed this meanwhile")).toBeVisible();
  expect(await stored()).toEqual(before);
  await card.getByRole("button", { name: "Load again" }).click();
  await expect(tiles(page)).toHaveCount(3);
});

test("Retry waits until a new order is saved or undone (issue 2450)", async ({ page }) => {
  await open(page);
  await fakePost("/fake/answer", { method: "POST", path, status: 503, body: {} });
  await upload(page, "late.png");
  const card = photos(page);
  const retry = card.getByRole("button", { name: "Retry" });
  await expect(retry).toBeEnabled();
  await card.getByRole("button", { name: "Move photo 2 left" }).click();
  await expect(retry).toBeDisabled();
  await expect(card.getByText("Save or undo the new order before adding photos.")).toBeVisible();
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  await retry.click();
  await expect(tiles(page)).toHaveCount(3);
  await expect(card.getByRole("button", { name: "Save" })).toHaveCount(0);
  expect(await stored()).toEqual([photo("photo-back"), photo("photo"), photo("upload-1")]);
});

// Issue 2489: the API says with a code that the photo's file is taken, or was deleted.
const refuse = (route: string, code: string) =>
  fakePost("/fake/answer", {
    method: "POST",
    path: route,
    status: 409,
    body: { type: "conflict", code, message: "internal words" },
  });
const ONE_BUSY =
  "This photo is being used in another save or an import, or is being deleted right now. Try again in a few minutes.";
const ONE_DELETED = "This photo was deleted from the library. Choose another one.";

test("library: a busy photo has its own text, the choice stays, and Retry adds it (issue 2489)", async ({
  page,
}) => {
  await open(page);
  const basics = page.getByRole("region", { name: "Basics" });
  await basics.getByLabel("Name").fill("My name");
  await photos(page).getByRole("button", { name: "Pick from library" }).click();
  const dialog = page.getByRole("dialog", { name: "Pick from library" });
  await dialog.getByLabel("Search name, tag or product").fill("box");
  await dialog.getByRole("checkbox", { name: "dome-box.png" }).check();
  await refuse("/admin/media/attach", "photo_file_busy");
  await dialog.getByRole("button", { name: "Add to this product" }).click();
  await expect(dialog.getByText(ONE_BUSY)).toBeVisible();
  await expect(dialog.getByText("Someone else changed this meanwhile")).toHaveCount(0);
  await expect(dialog.getByText("1 chosen")).toBeVisible();
  await expect(dialog.getByLabel("Search name, tag or product")).toHaveValue("box");
  await shot(page, "photos-library-busy");
  await dialog.getByRole("button", { name: "Retry" }).click();
  await expect(dialog).toBeHidden();
  await expect(tiles(page)).toHaveCount(3);
  await expect(basics.getByLabel("Name")).toHaveValue("My name");
});

test("library: a deleted photo is no longer chosen, the others are, and can be added (issue 2489)", async ({
  page,
}) => {
  await open(page);
  await photos(page).getByRole("button", { name: "Pick from library" }).click();
  const dialog = page.getByRole("dialog", { name: "Pick from library" });
  const add = dialog.getByRole("button", { name: "Add to this product" });
  await dialog.getByRole("checkbox", { name: "dome-box.png" }).check();
  await refuse("/admin/media/attach", "photo_deleted");
  await add.click();
  await expect(dialog.getByText(ONE_DELETED)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Retry" })).toHaveCount(0);

  // Two chosen; the first was deleted before this try: the API does not find it.
  await dialog.getByRole("checkbox", { name: "dome-side.png" }).check();
  await expect(dialog.getByText("2 chosen")).toBeVisible();
  await fakePost("/fake/answer", {
    method: "POST",
    path: "/admin/media/attach",
    status: 404,
    body: { type: "not_found", message: "internal words" },
  });
  const box = (await (
    await fetch(`${fake}/admin/media?q=box`, { headers: { authorization: `Bearer ${token({})}` } })
  ).json()) as { items: { id: string }[] };
  await fakePost("/fake/answer", {
    method: "GET",
    path: `/admin/media/${box.items[0]!.id}`,
    status: 404,
    body: {},
  });
  await add.click();
  await expect(
    dialog.getByText(
      "One of these photos was deleted from the library. Choose another one; the others stay chosen.",
    ),
  ).toBeVisible();
  await expect(dialog.getByText("1 chosen")).toBeVisible();
  await expect(dialog.getByRole("checkbox", { name: "dome-side.png" })).toBeChecked();
  await shot(page, "photos-library-deleted");
  await add.click();
  await expect(dialog).toBeHidden();
  expect(await posted("/admin/media/attach")).toEqual({
    product_id: id,
    media_ids: ["med_01JG3Z8Q4W5E6R7T8Y9W0V1A22"],
  });
  await expect(tiles(page)).toHaveCount(3);
});

test("upload: a busy or a deleted photo has its own text (issue 2489)", async ({ page }) => {
  await open(page);
  const card = photos(page);
  const choose = async (name: string) => {
    const chooser = page.waitForEvent("filechooser");
    await card.getByRole("button", { name: "+ Drop or choose photos" }).click();
    await (await chooser).setFiles([png(name)]);
  };
  await refuse(path, "photo_file_busy");
  await choose("busy.png");
  await expect(card.getByText(ONE_BUSY)).toBeVisible();
  await card.getByRole("button", { name: "Retry" }).click();
  await expect(tiles(page)).toHaveCount(3);
  // Stored once: Retry only added it to the product.
  expect((await requests()).filter((l) => l === "POST /admin/uploads")).toHaveLength(1);

  await refuse(path, "photo_deleted");
  await choose("gone.png");
  await expect(card.getByText(ONE_DELETED)).toBeVisible();
  await expect(card.getByRole("button", { name: "Retry" })).toHaveCount(0);
  await card.getByRole("button", { name: "Dismiss" }).click();
  await expect(tiles(page)).toHaveCount(3);
});
