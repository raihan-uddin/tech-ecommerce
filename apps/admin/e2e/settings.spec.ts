import { expect, test, type Page } from "@playwright/test";

// Settings (issues 469, 472, 478) on the fake API (e2e/fake-settings.mjs): the section list, Store
// details and Installation prices, each card with its own Save.
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const old = (path: string) => new RegExp(`^https://admin\\.[a-z0-9.-]+/app${path}$`);
const shots = process.env.SHOTS_DIR;

const OWNER = [
  "settings.view",
  "settings.edit",
  "builder.edit",
  "theme.view",
  "audit.view",
  "staff.manage",
];

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

async function fakePost(route: string, body: unknown) {
  await fetch(`${fake}${route}`, { method: "POST", body: JSON.stringify(body) });
}

type Stored = {
  business: Record<string, unknown> & { phones: unknown[]; emails: Record<string, unknown> };
  builder: { motion_multiplier: number; installation: Record<string, unknown> } | null;
};
const stored = async () => (await (await fetch(`${fake}/fake/settings`)).json()) as Stored;

async function writes(): Promise<string[]> {
  const log = (await (await fetch(`${fake}/log`)).json()) as string[];
  return log.filter((l) => l.startsWith("POST /admin/"));
}

async function open(page: Page, path: string, permissions = OWNER, role = "owner") {
  await fakePost("/fake/me", { role, permissions, hidden_menu: [] });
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
  await page.goto(path);
}

const card = (page: Page, title: string) => page.getByRole("region", { name: title, exact: true });
const saveOf = (page: Page, title: string) =>
  card(page, title).getByRole("button", { name: "Save", exact: true });

async function shot(page: Page, name: string) {
  if (shots) {
    await page.screenshot({ path: `${shots}/${process.env.CLIENT}-${name}.png`, fullPage: true });
  }
}

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("the section list: built sections here, the rest in the old admin in a new tab", async ({
  page,
}) => {
  await open(page, "/settings");
  await expect(page).toHaveURL(`${app}/settings/store`);
  const list = page.getByRole("navigation", { name: "Settings sections" });
  await expect(list.getByRole("link", { name: /^Store details/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
  const notifications = list.getByRole("link", { name: /^Notifications/ });
  await expect(notifications).toHaveAttribute("href", old("/settings/notifications"));
  await expect(notifications).toHaveAttribute("target", "_blank");
  await expect(list.getByRole("link", { name: /^Package Builder rules/ })).toHaveAttribute(
    "href",
    old("/builder-rules"),
  );
  await list.getByRole("link", { name: /^Installation prices/ }).click();
  await expect(page).toHaveURL(`${app}/settings/installation`);
  await expect(card(page, "Installation prices")).toBeVisible();
  await shot(page, "settings-installation-1440");
});

test("store details: Save shows on the changed card only and keeps the rest of the setting", async ({
  page,
}) => {
  await open(page, "/settings/store");
  await expect(card(page, "Contact").getByLabel("Hotline (mobile)")).toHaveValue("01712345678");
  for (const title of ["Business", "Contact", "Legal numbers"]) {
    await expect(saveOf(page, title)).toHaveCount(0);
  }
  // A wrong number is marked and nothing is sent.
  await card(page, "Contact").getByLabel("Hotline (mobile)").fill("12345");
  await expect(card(page, "Contact")).toContainText("Type a Bangladesh mobile number");
  await expect(saveOf(page, "Business")).toHaveCount(0);
  await saveOf(page, "Contact").click();
  await expect(card(page, "Contact").getByLabel("Hotline (mobile)")).toBeFocused();
  expect(await writes()).toEqual([]);

  await card(page, "Contact").getByLabel("Hotline (mobile)").fill("01911222333");
  await card(page, "Contact").getByLabel("Email: sales (optional)").fill("sales@example.test");
  await shot(page, "settings-store-dirty-1440");
  await saveOf(page, "Contact").click();
  await expect(card(page, "Contact").getByRole("status")).toHaveText("Saved");
  await expect(saveOf(page, "Contact")).toHaveCount(0);
  const { business } = await stored();
  expect(business).toMatchObject({
    hotline: "01911222333",
    emails: { info: "info@example.test", sales: "sales@example.test", support: null },
    legal_name: "Demo Shop Ltd",
  });
  // Parts these cards do not show are sent back as they were.
  expect(business.phones).toEqual([{ label: "sales", number: "01812345678" }]);

  // An empty optional box is saved as none.
  await card(page, "Legal numbers").getByLabel("Trade licence no. (optional)").fill("");
  await saveOf(page, "Legal numbers").click();
  await expect(card(page, "Legal numbers").getByRole("status")).toHaveText("Saved");
  expect((await stored()).business.legal).toMatchObject({ trade_licence: null });
});

test("store details: a refused save keeps what was typed and says so", async ({ page }) => {
  await open(page, "/settings/store");
  await fakePost("/fake/settings", { businessInvalid: true });
  await card(page, "Business").getByLabel("Short name").fill("Demo 2");
  await saveOf(page, "Business").click();
  await expect(card(page, "Business").getByRole("alert")).toContainText("Not saved");
  await expect(card(page, "Business").getByLabel("Short name")).toHaveValue("Demo 2");
  await saveOf(page, "Business").click();
  await expect(card(page, "Business").getByRole("status")).toHaveText("Saved");
  expect((await stored()).business.short_name).toBe("Demo 2");
});

test("installation prices: bands changed, added and saved with the other rules kept", async ({
  page,
}) => {
  await open(page, "/settings/installation");
  const prices = card(page, "Installation prices");
  await expect(prices.getByLabel("By package value (bands)")).toBeChecked();
  await expect(prices).toContainText("Up to ৳15,000");
  await expect(prices).toContainText("৳15,001 – ৳30,000");
  await expect(saveOf(page, "Installation prices")).toHaveCount(0);

  await prices.getByLabel("Band 2: installation price (৳)").fill("2,500");
  await prices.getByRole("button", { name: "Add a band" }).click();
  await expect(prices.getByLabel("Band 3: parts up to (৳)")).toHaveValue("60000");
  await expect(prices).toContainText("Above ৳60,000: site survey quote");
  // A band that does not end above the one before it is marked, and not sent.
  await prices.getByLabel("Band 3: parts up to (৳)").fill("20000");
  await expect(prices).toContainText("Each band must end above the one before it.");
  await saveOf(page, "Installation prices").click();
  expect(await writes()).toEqual([]);
  await prices.getByLabel("Band 3: parts up to (৳)").fill("60000");
  await prices.getByLabel("Band 3: installation price (৳)").fill("3500");
  await shot(page, "settings-installation-dirty-1440");
  await saveOf(page, "Installation prices").click();
  await expect(prices.getByRole("status")).toHaveText("Saved");
  const { builder } = await stored();
  expect(builder?.installation).toEqual({
    pricing: "bands",
    bands: [
      { up_to: 15000, price: 1500 },
      { up_to: 30000, price: 2500 },
      { up_to: 60000, price: 3500 },
    ],
    above_15ft_per_camera: 300,
  });
  expect(builder?.motion_multiplier).toBe(3);

  // Removed, then by phone: the bands are kept but not used.
  await prices.getByRole("button", { name: "Remove band 3" }).click();
  await prices.getByLabel("Confirmed by phone").check();
  await expect(prices.getByLabel("Band 1: parts up to (৳)")).toBeDisabled();
  await saveOf(page, "Installation prices").click();
  await expect(prices.getByRole("status")).toHaveText("Saved");
  expect((await stored()).builder?.installation).toMatchObject({
    pricing: "phone",
    bands: [
      { up_to: 15000, price: 1500 },
      { up_to: 30000, price: 2500 },
    ],
  });
});

test("installation prices: changed meanwhile, nothing saved, Load again shows theirs", async ({
  page,
}) => {
  await open(page, "/settings/installation");
  const prices = card(page, "Installation prices");
  await prices.getByLabel("Camera mounted above 15 ft, per camera (৳)").fill("500");
  await fakePost("/fake/settings", { touchBuilder: true });
  await saveOf(page, "Installation prices").click();
  await expect(prices).toContainText("Someone else changed this meanwhile");
  expect((await stored()).builder?.installation).toMatchObject({ above_15ft_per_camera: 300 });
  await prices.getByRole("button", { name: "Load again" }).click();
  await expect(prices.getByLabel("Camera mounted above 15 ft, per camera (৳)")).toHaveValue("300");
  await prices.getByLabel("Camera mounted above 15 ft, per camera (৳)").fill("500");
  await saveOf(page, "Installation prices").click();
  await expect(prices.getByRole("status")).toHaveText("Saved");
  expect((await stored()).builder).toMatchObject({
    motion_multiplier: 4,
    installation: { above_15ft_per_camera: 500 },
  });
});

test("installation prices: nothing saved yet, the shop's preset method shows", async ({ page }) => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
  await fakePost("/fake/settings", { builderUnset: true });
  await open(page, "/settings/installation");
  const prices = card(page, "Installation prices");
  await expect(prices.getByLabel("Confirmed by phone")).toBeChecked();
  await expect(saveOf(page, "Installation prices")).toHaveCount(0);
});

test("rights: read-only staff see no Save; others see only their sections", async ({ page }) => {
  await open(page, "/settings/store", ["settings.view"], "accounts");
  await expect(page.getByText("only the Owner or a Manager can change them")).toBeVisible();
  await expect(card(page, "Contact").getByLabel("Hotline (mobile)")).toBeDisabled();
  await page.goto("/settings/installation");
  await expect(
    card(page, "Installation prices").getByLabel("Band 1: parts up to (৳)"),
  ).toBeDisabled();
  await expect(saveOf(page, "Installation prices")).toHaveCount(0);

  // Content & SEO: store details (read here), never installation prices.
  await open(page, "/settings", ["content.publish", "content.view"], "content");
  await expect(page).toHaveURL(`${app}/settings/store`);
  const list = page.getByRole("navigation", { name: "Settings sections" });
  await expect(list.getByRole("link", { name: /^Installation prices/ })).toHaveCount(0);
  await expect(list.getByRole("link", { name: /^Notifications/ })).toHaveCount(0);
  await page.goto("/settings/installation");
  await expect(page.getByRole("heading", { name: "Your role does not allow this" })).toBeVisible();

  // No settings at all: an empty page that says so.
  await open(page, "/settings", ["orders.view"], "support");
  await expect(page.getByText("Your role has no settings to see.")).toBeVisible();
});

test("on a tablet and a phone the page fits", async ({ page }) => {
  for (const width of [820, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page, "/settings/installation");
    await expect(card(page, "Installation prices")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    await shot(page, `settings-installation-${width}`);
  }
});
