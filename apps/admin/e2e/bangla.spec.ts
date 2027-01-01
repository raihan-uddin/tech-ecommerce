import { expect, test, type Page } from "@playwright/test";

// Issue 2371: the product screen's Bangla version card, on the fake API (e2e/fake-medusa.mjs).
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const id = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2P";
const contentPath = `/admin/products/${id}/content`;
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

const card = (page: Page) => page.getByRole("region", { name: "বাংলা version" });

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (!dir) return;
  await card(page).scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
  await card(page).screenshot({ path: `${dir}/${name}-card.png` });
}

async function writes(): Promise<string[]> {
  const log = (await (await fetch(`${fake}/log`)).json()) as string[];
  return log.filter((l) => l.startsWith("POST /admin/"));
}

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("fills from English, saves only the Bangla keys, and Save shows only with changes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page);
  const c = card(page);
  const name = c.getByLabel("Name in Bangla");
  await expect(name).toHaveValue("");
  await expect(name).toHaveAttribute("lang", "bn");
  await expect(c.getByText("Empty: the Bangla page shows the English name.")).toBeVisible();
  await expect(c.getByRole("button", { name: "Save" })).toHaveCount(0);
  await shot(page, "bangla-1440-empty");

  await c.getByRole("button", { name: "Copy English to start" }).click();
  await expect(name).toHaveValue("Dome Camera 4MP");
  await expect(c.getByLabel("Description in Bangla")).toHaveValue(
    "A 4 MP dome camera for indoor use.",
  );
  // Nothing left to copy into.
  await expect(c.getByRole("button", { name: "Copy English to start" })).toHaveCount(0);

  await name.fill("ডোম ক্যামেরা 4MP");
  await c.getByLabel("Short summary in Bangla").fill("ঘরের ভেতরের জন্য ছোট ক্যামেরা।");
  // The counter counts what a reader sees as letters (conjuncts as one), as the shop does.
  await expect(c.getByText(/^\d+ \/ 200$/)).toBeVisible();
  await expect(c.getByText("Empty: the Bangla page shows the English name.")).toHaveCount(0);
  await shot(page, "bangla-1440-editing");
  await c.getByRole("button", { name: "Save" }).click();
  await expect(c.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  await expect(c.getByRole("button", { name: "Save" })).toHaveCount(0);

  const sent = await (await fetch(`${fake}/fake/body?path=${contentPath}`)).json();
  expect(sent).toEqual({
    title_bn: "ডোম ক্যামেরা 4MP",
    description_bn: "A 4 MP dome camera for indoor use.",
    summary_bn: "ঘরের ভেতরের জন্য ছোট ক্যামেরা।",
  });
  const stored = await (await fetch(`${fake}/fake/state`)).json();
  expect(stored.metadata).toMatchObject({ warranty: 12, title_bn: "ডোম ক্যামেরা 4MP" });

  // A reload shows what was saved.
  await page.reload();
  await expect(card(page).getByLabel("Name in Bangla")).toHaveValue("ডোম ক্যামেরা 4MP");

  // Clearing sends "" for that key only.
  await card(page).getByLabel("Short summary in Bangla").fill("");
  await card(page).getByRole("button", { name: "Save" }).click();
  await expect(card(page).getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect(await (await fetch(`${fake}/fake/body?path=${contentPath}`)).json()).toEqual({
    summary_bn: "",
  });
});

test("an over-long name is refused before sending", async ({ page }) => {
  await open(page);
  const c = card(page);
  await c.getByLabel("Name in Bangla").fill("ক".repeat(201));
  await c.getByRole("button", { name: "Save" }).click();
  await expect(c.getByText("Too long: at most 200 characters.")).toBeVisible();
  await expect(c.getByLabel("Name in Bangla")).toBeFocused();
  expect(await writes()).toEqual([]);
});

test("changed meanwhile: nothing is sent and the typing stays", async ({ page }) => {
  await open(page);
  const c = card(page);
  await c.getByLabel("Name in Bangla").fill("নতুন নাম");
  await fakePost("/fake/product/touch", {});
  await c.getByRole("button", { name: "Save" }).click();
  await expect(c.getByText("Changed meanwhile, check and save again")).toBeVisible();
  await expect(c.getByLabel("Name in Bangla")).toHaveValue("নতুন নাম");
  expect(await writes()).toEqual([]);
});

test("a server refusal keeps the typing and says so", async ({ page }) => {
  await open(page, writer);
  const c = card(page);
  await c.getByLabel("Name in Bangla").fill("নাম");
  await fakePost("/fake/answer", { method: "POST", path: contentPath, status: 403, body: {} });
  await c.getByRole("button", { name: "Save" }).click();
  await expect(c.getByText("Your role does not allow this")).toBeVisible();
  await expect(c.getByLabel("Name in Bangla")).toHaveValue("নাম");
});

test("a Writer may edit the Bangla text", async ({ page }) => {
  await open(page, writer);
  const c = card(page);
  await c.getByLabel("Name in Bangla").fill("নাম");
  await c.getByRole("button", { name: "Save" }).click();
  await expect(c.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect(await writes()).toContain(`POST ${contentPath}`);
});

test("a role without the right sees the card read-only, with no Save and no copy chip", async ({
  page,
}) => {
  await open(page, viewer);
  const c = card(page);
  await expect(c.getByLabel("Name in Bangla")).toBeDisabled();
  await expect(c.getByLabel("Description in Bangla")).toBeDisabled();
  await expect(c.getByRole("button")).toHaveCount(0);
});

test("fits a phone: 390 wide, no sideways scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await card(page).getByRole("button", { name: "Copy English to start" }).click();
  await card(page).getByLabel("Name in Bangla").fill("ডোম ক্যামেরা 4MP");
  await expect(card(page).getByRole("button", { name: "Save" })).toBeVisible();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
  await shot(page, "bangla-390");
});
