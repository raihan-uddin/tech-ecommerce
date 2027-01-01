import { expect, test, type Page } from "@playwright/test";

// Issue 2362: the product's search appearance card, on the fake API (e2e/fake-medusa.mjs, block
// "Search appearance").
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const id = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2P";
const seoPath = `/admin/products/${id}/seo`;
const editor = {
  role: "manager",
  permissions: ["catalogue.view", "catalogue.edit", "media.view"],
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

const card = (page: Page) => page.getByRole("region", { name: "Search appearance (SEO)" });
const save = (page: Page) => card(page).getByRole("button", { name: "Save", exact: true });

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (!dir) return;
  await card(page).scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("previews fall back to the name; typing updates counters and previews; Save only when changed", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page);
  const c = card(page);
  const en = c.getByTestId("serp-preview-en");
  const bn = c.getByTestId("serp-preview-bn");
  await expect(en).toContainText("Dome Camera 4MP");
  await expect(en).toContainText("A 4 MP dome camera for indoor use.");
  await expect(en).toContainText("dome-camera-4mp");
  await expect(bn).toContainText("bn › dome-camera-4mp");
  await expect(bn).toHaveAttribute("lang", "bn");
  await expect(save(page)).toHaveCount(0);
  await shot(page, `seo-1440-${process.env.CLIENT ?? "default"}`);

  const title = c.getByRole("textbox", { name: "Search title (English)" });
  await title.fill("Acme dome 4MP for shops");
  await expect(c.getByTestId("count-seo_title")).toHaveText("23 / 60");
  await expect(c.getByTestId("count-seo_title")).toHaveAttribute("data-tone", "ok");
  await expect(en).toContainText("Acme dome 4MP for shops");
  // Bangla falls back to the English override.
  await expect(bn).toContainText("Acme dome 4MP for shops");
  await expect(save(page)).toBeVisible();

  await title.fill("word ".repeat(14));
  await expect(c.getByTestId("count-seo_title")).toHaveAttribute("data-tone", "warn");
  await expect(c.getByText("Google cuts it about here")).toBeVisible();

  // Back to what was saved: no Save.
  await title.fill("");
  await expect(save(page)).toHaveCount(0);
});

test("suggestions fill the fields; Save sends only what changed", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page);
  const c = card(page);
  await c
    .getByRole("button", {
      name: "Use suggestion: Acme Vision Dome Camera 4MP DC-4MP",
      exact: true,
    })
    .click();
  await expect(c.getByRole("textbox", { name: "Search title (English)" })).toHaveValue(
    "Acme Vision Dome Camera 4MP DC-4MP",
  );
  // A suggestion that is already in the field is not offered again.
  await expect(
    c.getByRole("button", {
      name: "Use suggestion: Acme Vision Dome Camera 4MP DC-4MP",
      exact: true,
    }),
  ).toHaveCount(0);
  await c
    .getByRole("button", {
      name: "Use suggestion: Acme Vision Dome Camera 4MP DC-4MP: Night vision.",
    })
    .click();
  await c.getByRole("textbox", { name: "Search description (বাংলা)" }).fill("ঘরের জন্য ডোম ক্যামেরা");
  await save(page).click();
  await expect(c.getByRole("status")).toHaveText("Saved");
  await expect(save(page)).toHaveCount(0);
  expect(await posted(seoPath)).toEqual({
    seo_title: "Acme Vision Dome Camera 4MP DC-4MP",
    seo_description: "Acme Vision Dome Camera 4MP DC-4MP: Night vision.",
    seo_description_bn: "ঘরের জন্য ডোম ক্যামেরা",
  });
  const state = (await (await fetch(`${fake}/fake/state`)).json()) as {
    metadata: Record<string, unknown>;
  };
  expect(state.metadata.seo_description_bn).toBe("ঘরের জন্য ডোম ক্যামেরা");
  await expect(c.getByTestId("serp-preview-bn")).toContainText("ঘরের জন্য ডোম ক্যামেরা");
});

test("sharing image from a product photo, the library or a link; a bad link is refused here", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page);
  const c = card(page);
  const link = c.getByRole("textbox", { name: "Or paste a link" });
  await c.getByRole("button", { name: "Use photo 2" }).click();
  await expect(c.getByRole("button", { name: "Use photo 2" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(link).toHaveValue(`${fake}/fake/photo-back.png`);

  await c.getByRole("button", { name: "Pick from library" }).click();
  const dialog = page.getByRole("dialog", { name: "Pick a sharing image" });
  await dialog.getByRole("button", { name: "Use dome-side.png" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(link).toHaveValue(`${fake}/fake/lib-side.png`);

  await link.fill("http://elsewhere.example/a.jpg");
  await expect(c.getByText("Use an https:// link, or a path on this shop")).toBeVisible();
  await save(page).click();
  await expect(link).toBeFocused();
  expect(await writes()).toEqual([]);

  await link.fill("/media/share.jpg");
  // A path of the shop is shown from the shop's host; one that does not load says so.
  await expect(c.getByRole("note")).toHaveText(/Preview not available/);
  await save(page).click();
  await expect(c.getByRole("status")).toHaveText("Saved");
  expect(await posted(seoPath)).toEqual({ og_image: "/media/share.jpg" });

  await c.getByRole("button", { name: "Remove" }).click();
  await save(page).click();
  await expect(c.getByRole("status")).toHaveText("Saved");
  expect(await posted(seoPath)).toEqual({ og_image: "" });
});

test("a Writer saves texts; without the media right there is no library", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page, writer);
  const c = card(page);
  await expect(c.getByRole("button", { name: "Pick from library" })).toHaveCount(0);
  await c.getByRole("textbox", { name: "Search title (বাংলা)" }).fill("ডোম ক্যামেরা");
  await save(page).click();
  await expect(c.getByRole("status")).toHaveText("Saved");
  expect(await posted(seoPath)).toEqual({ seo_title_bn: "ডোম ক্যামেরা" });
});

test("a read-only role sees the texts and previews but cannot change them", async ({ page }) => {
  await fakePost("/fake/seo", { seo_title: "Saved title", og_image: "/media/share.jpg" });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page, viewer);
  const c = card(page);
  await expect(c.getByRole("textbox", { name: "Search title (English)" })).toHaveValue(
    "Saved title",
  );
  await expect(c.getByRole("textbox", { name: "Search title (English)" })).toBeDisabled();
  await expect(c.getByRole("textbox", { name: "Search description (English)" })).toBeDisabled();
  await expect(c.getByRole("textbox", { name: "Or paste a link" })).toBeDisabled();
  await expect(c.getByRole("button")).toHaveCount(0);
  await expect(c.getByRole("textbox", { name: "Or paste a link" })).toHaveValue("/media/share.jpg");
  await expect(c.getByTestId("serp-preview-en")).toContainText("Saved title");
});

test("changed meanwhile: the save is refused and what was typed stays", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page);
  const c = card(page);
  const title = c.getByRole("textbox", { name: "Search title (English)" });
  await title.fill("Typed before the clash");
  await fakePost("/fake/product/touch");
  await save(page).click();
  await expect(c.getByText("Changed meanwhile, check and save again")).toBeVisible();
  await expect(title).toHaveValue("Typed before the clash");
  expect(await writes()).toEqual([]);
});

test("the server's refusal is shown and the text stays", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page);
  await fakePost("/fake/answer", { method: "POST", path: seoPath, status: 403, body: {} });
  const c = card(page);
  const title = c.getByRole("textbox", { name: "Search title (English)" });
  await title.fill("Not allowed after all");
  await save(page).click();
  await expect(c.getByText("Your role does not allow this")).toBeVisible();
  await expect(title).toHaveValue("Not allowed after all");
});

test("leaving with unsaved changes asks first", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page);
  await card(page).getByRole("textbox", { name: "Search title (English)" }).fill("Unsaved");
  const asked = new Promise<string>((resolve) =>
    page.once("dialog", async (d) => {
      resolve(d.type());
      await d.dismiss();
    }),
  );
  await page.close({ runBeforeUnload: true });
  expect(await asked).toBe("beforeunload");
});

test("phone width: the card fits without sideways scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const c = card(page);
  await c.getByRole("textbox", { name: "Search title (English)" }).fill("Acme dome 4MP for shops");
  await expect(save(page)).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  const box = await c.boundingBox();
  expect(box!.width).toBeLessThanOrEqual(390);
  await shot(page, `seo-390-${process.env.CLIENT ?? "default"}`);
});

test("typing while a save runs is kept; the saved text is what the server stored", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page);
  const c = card(page);
  const title = c.getByRole("textbox", { name: "Search title (English)" });
  await title.fill("Spaced   out  title ");
  await save(page).click();
  await expect(c.getByRole("status")).toHaveText("Saved");
  // The server tidied the spaces: the field shows that, and nothing is left to save.
  await expect(title).toHaveValue("Spaced out title");
  await expect(save(page)).toHaveCount(0);

  await fakePost("/fake/slow", { ms: 1500 });
  // While saving, the button's text is hidden behind a spinner.
  const button = c.locator("button[type=submit]");
  await title.fill("First");
  await save(page).click();
  await expect(button).toHaveAttribute("aria-busy", "true");
  await title.fill("First and more");
  await expect(button).not.toHaveAttribute("aria-busy", "true");
  expect(await posted(seoPath)).toEqual({ seo_title: "First" });
  await expect(title).toHaveValue("First and more");
  // Still changed against what was saved: Save stays for the rest.
  await expect(save(page)).toBeVisible();
});
