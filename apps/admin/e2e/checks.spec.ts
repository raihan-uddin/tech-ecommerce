import { expect, test, type Page } from "@playwright/test";

// Issue 2365: the product screen's data check banner, on the fake API (e2e/fake-medusa.mjs).
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const id = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2P";
const flagPath = `/admin/products/${id}/check`;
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
const twin = {
  id: "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B",
  title: "Acme Dome 4MP",
  handle: "acme-dome-4mp",
};
const open_check = {
  product_id: id,
  reasons: ["unit_unclear", "no_price"],
  note: "Is it one camera or a pair?",
  status: "open",
  flagged_by: "user_2",
  flagged_at: "2026-12-31T04:30:00.000Z",
  checked_by: null,
  checked_at: null,
};

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

async function fakePost(route: string, body: unknown) {
  await fetch(`${fake}${route}`, { method: "POST", body: JSON.stringify(body) });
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

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

async function writes(): Promise<string[]> {
  const log = (await (await fetch(`${fake}/log`)).json()) as string[];
  return log.filter((l) => l.startsWith("POST /admin/"));
}

const banner = (page: Page) => page.getByRole("region", { name: "Needs a check" });
const duplicates = (page: Page) => page.getByRole("region", { name: "Possible duplicates" });

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("shows the open check and the possible duplicates, and marks it checked", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await fakePost("/fake/check", { check: open_check, twins: [twin] });
  await open(page);
  await expect(banner(page).getByRole("listitem")).toHaveText(["Unit unclear", "No price"]);
  await expect(banner(page).getByText("Is it one camera or a pair?")).toBeVisible();
  await expect(banner(page).getByText("Flagged on December 31, 2026.")).toBeVisible();
  const link = duplicates(page).getByRole("link", { name: "Acme Dome 4MP" });
  await expect(link).toHaveAttribute("href", `/catalogue/products/${twin.id}`);
  // With an open check there is nothing more to flag.
  await expect(page.getByRole("button", { name: "Flag for check" })).toHaveCount(0);
  await shot(page, "checks-1440-open");

  await banner(page).getByRole("button", { name: "Mark as checked" }).click();
  await expect(banner(page)).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "Marked as checked" })).toBeAttached();
  expect(await writes()).toEqual([`POST ${flagPath}/resolve`]);
  // The duplicates stay: they are found, not flagged.
  await expect(duplicates(page)).toBeVisible();
});

test("flags for check with a suggested reason, a note and the draft switch", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await fakePost("/fake/check", { twins: [twin] });
  await fakePost("/fake/product/status", { status: "published" });
  await open(page);
  const status = page.getByRole("region", { name: "Status" });
  await expect(status.getByRole("radio", { name: "Published" })).toBeChecked();
  // A pick left unsaved before the flag (review of #2384).
  await status.getByRole("radio", { name: "Draft" }).check();
  await page.getByRole("button", { name: "Flag for check" }).click();
  const form = page.getByRole("region", { name: "Flag for check" });
  await expect(form.getByRole("button", { name: "Listed twice (suggested)" })).toBeVisible();
  // The Flag button shows once a reason is picked.
  await expect(form.getByRole("button", { name: "Flag for check" })).toHaveCount(0);
  await form.getByRole("button", { name: /Listed twice/ }).click();
  await form.getByRole("button", { name: "No price" }).click();
  await form.getByLabel("Note").fill("Same as the Acme one? ");
  await expect(form.getByText("21 / 500")).toBeVisible();
  await form.getByLabel(/Also take it off the website/).check();
  await shot(page, "checks-1440-flag");
  await form.getByRole("button", { name: "Flag for check" }).click();

  await expect(banner(page).getByRole("listitem")).toHaveText(["No price", "Listed twice"]);
  // The draft is drawn at once, in the Status card too.
  await expect(status.getByRole("radio", { name: "Draft" })).toBeChecked();
  await expect(
    page.getByRole("main").locator("p").filter({ hasText: "SKU: DC-4MP-01" }).first(),
  ).toHaveText(/^Draft\s*SKU: DC-4MP-01$/);
  // A click after the flag is kept: the card does not jump back to the status it followed.
  await status.getByRole("radio", { name: "Published" }).check();
  await page.waitForTimeout(300);
  await expect(status.getByRole("radio", { name: "Published" })).toBeChecked();
  const sent = await (await fetch(`${fake}/fake/body?path=${flagPath}`)).json();
  expect(sent).toEqual({
    reasons: ["no_price", "duplicate"],
    note: "Same as the Acme one?",
    draft: true,
  });
});

test("a Writer may flag and resolve, but is not offered the draft switch", async ({ page }) => {
  await open(page, writer);
  await page.getByRole("button", { name: "Flag for check" }).click();
  const form = page.getByRole("region", { name: "Flag for check" });
  await expect(form.getByLabel(/Also take it off the website/)).toHaveCount(0);
  await form.getByRole("button", { name: "Other" }).click();
  await form.getByRole("button", { name: "Flag for check" }).click();
  await expect(banner(page).getByRole("listitem")).toHaveText(["Other"]);
  expect(await (await fetch(`${fake}/fake/body?path=${flagPath}`)).json()).toEqual({
    reasons: ["other"],
  });
  await banner(page).getByRole("button", { name: "Mark as checked" }).click();
  await expect(banner(page)).toHaveCount(0);
});

test("a role without the right sees the banner but cannot flag or resolve", async ({ page }) => {
  await fakePost("/fake/check", { check: open_check, twins: [twin] });
  await open(page, viewer);
  await expect(banner(page)).toBeVisible();
  await expect(banner(page).getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Flag for check" })).toHaveCount(0);
});

test("nothing to show and no right: no banner at all", async ({ page }) => {
  await open(page, viewer);
  await expect(page.getByRole("region", { name: "Basics" })).toBeVisible();
  await expect(banner(page)).toHaveCount(0);
  await expect(duplicates(page)).toHaveCount(0);
  await expect(page.getByText("Something wrong with this product?")).toHaveCount(0);
});

test("a refused flag keeps the form as typed", async ({ page }) => {
  await open(page, writer);
  await page.getByRole("button", { name: "Flag for check" }).click();
  const form = page.getByRole("region", { name: "Flag for check" });
  await form.getByRole("button", { name: "Other" }).click();
  await form.getByLabel("Note").fill("please look");
  await fakePost("/fake/answer", { method: "POST", path: flagPath, status: 403, body: {} });
  await form.getByRole("button", { name: "Flag for check" }).click();
  await expect(form.getByText("Your role does not allow this")).toBeVisible();
  await expect(form.getByLabel("Note")).toHaveValue("please look");
  await expect(form.getByRole("button", { name: "Other" })).toHaveAttribute("aria-pressed", "true");
});

test("a check resolved meanwhile: the banner reads again", async ({ page }) => {
  await fakePost("/fake/check", { check: open_check });
  await open(page, writer);
  await expect(banner(page)).toBeVisible();
  // Someone else marks it checked first.
  await fakePost("/fake/check", { check: { ...open_check, status: "checked" } });
  await banner(page).getByRole("button", { name: "Mark as checked" }).click();
  await expect(banner(page)).toHaveCount(0);
});

test("a failed read offers Retry and the screen goes on", async ({ page }) => {
  await fakePost("/fake/answer", {
    method: "GET",
    path: "/admin/product-checks",
    status: 503,
    body: {},
  });
  await fakePost("/fake/check", { check: open_check });
  await open(page);
  await expect(page.getByRole("region", { name: "Basics" })).toBeVisible();
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(banner(page)).toBeVisible();
});

test("fits a phone: 390 wide, no sideways scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fakePost("/fake/check", { check: open_check, twins: [twin] });
  await open(page);
  await expect(banner(page)).toBeVisible();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
  await shot(page, "checks-390");
});
