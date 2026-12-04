import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { axeViolations } from "./helpers.ts";

// Theme & Layout (issue 353): what the shop publishes in admin shows on the storefront, and with
// nothing published the shop looks as it was built. The theme is one setting for the whole shop,
// so this file runs alone, after every other test (the "theme" project in playwright.config.ts).
const SECRET = process.env.REVALIDATE_SECRET;
test.skip(
  !process.env.E2E_BASE_URL || !process.env.E2E_MOCK || !SECRET || !process.env.CLIENT,
  "needs E2E_BASE_URL, E2E_MOCK=1, REVALIDATE_SECRET and CLIENT",
);
test.describe.configure({ mode: "serial" });

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";

/** The client's palettes: the first is the one the shop is built with. */
function palettes(): string[] {
  const file = new URL(`../../clients/${process.env.CLIENT}/theme.json`, import.meta.url);
  return (JSON.parse(readFileSync(file, "utf8")) as { themes: { id: string }[] }).themes.map(
    (t) => t.id,
  );
}

const preset = (patch: object = {}) => ({
  palette: palettes()[0],
  radius: "rounded",
  card_style: "elevated",
  heading_font: "inter",
  flags: { installation: true, shopper_dark_mode: false },
  ...patch,
});

/** What "Publish" does: the Store API answers the new theme and the `settings` tag is dropped. */
async function publish(request: APIRequestContext, theme: object | null) {
  await request.post(`${MOCK}/__mock/theme`, theme ? { data: theme } : {});
  const body = JSON.stringify({ tags: ["settings"] });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const res = await request.post("/api/revalidate", {
    headers: {
      "content-type": "application/json",
      "x-revalidate-timestamp": timestamp,
      "x-revalidate-signature":
        "sha256=" + createHmac("sha256", SECRET!).update(`${timestamp}.${body}`).digest("hex"),
    },
    data: body,
  });
  expect(res.status()).toBe(200);
}

const html = async (request: APIRequestContext, path = "/") => (await request.get(path)).text();
const fontFiles = (page: Page) => {
  const seen: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith(".woff2")) seen.push(r.url());
  });
  return seen;
};

test.afterAll(async ({ request }) => {
  await publish(request, null);
});

test("nothing published, or the defaults published: the built look and no theme CSS", async ({
  request,
  page,
}) => {
  const built = `<html lang="en" data-theme="${palettes()[0]}" data-appearance="light">`;
  // The first publish of the defaults changes nothing: same <html>, no theme CSS, no script.
  for (const theme of [null, preset()]) {
    await publish(request, theme);
    const page = await html(request);
    expect(page).toContain(built);
    expect(page).not.toContain("tn-theme");
    expect(page).not.toContain("tn_appearance");
  }

  const fonts = fontFiles(page);
  await page.goto("/");
  await expect(page.getByRole("switch")).toHaveCount(0);
  expect(fonts.filter((f) => /poppins|montserrat/.test(f))).toEqual([]);
});

test("another palette, soft flat cards and a heading font: there on first paint, only what was chosen is loaded", async ({
  request,
  page,
}) => {
  const [, other] = palettes();
  await publish(
    request,
    preset({ palette: other, radius: "soft", card_style: "flat", heading_font: "poppins" }),
  );

  // Server-rendered: the first bytes already carry the palette, so there is no flash.
  const first = await html(request);
  expect(first).toContain(`data-theme="${other}"`);
  // One palette in the page: the chosen one. (The default one stays in the bundled stylesheet.)
  const style = /<style[^>]*data-href="tn-theme"[^>]*>(.*?)<\/style>/s.exec(first)?.[1] ?? "";
  expect(style.match(/\[data-theme="[^"]+"\]/g)?.every((s) => s.includes(other!))).toBe(true);

  const fonts = fontFiles(page);
  await page.goto("/");
  const card = page.locator("main article").first();
  await expect(card).toHaveCSS("border-radius", "16px");
  await expect(card).toHaveCSS("box-shadow", "none");
  await expect(page.locator("h1").first()).toHaveCSS("font-family", /^"?Poppins/);
  // Body text keeps Inter.
  await expect(page.locator("body")).toHaveCSS("font-family", /^"?Inter/);
  await expect.poll(() => fonts.some((f) => f.includes("poppins"))).toBe(true);
  expect(fonts.filter((f) => f.includes("montserrat"))).toEqual([]);

  for (const path of [
    "/",
    "/cctv-camera/ip-camera?limit=60",
    "/hikvision-ipc2102-4mp",
    "/account/login",
    "/bn",
    "/bn/hikvision-ipc2102-4mp",
  ]) {
    await page.goto(path);
    expect([path, await axeViolations(page)]).toEqual([path, []]);
  }
  await page.goto("/checkout");
  await expect(page.locator("html")).toHaveAttribute("data-theme", other!);
});

test("a value the shop was not built with keeps the default look", async ({ request }) => {
  await publish(request, preset({ palette: "no-such-palette", radius: "99px" }));
  const page = await html(request);
  expect(page).toContain(`data-theme="${palettes()[0]}"`);
  expect(page).not.toContain("tn-theme");
});

test("installation switched off: the shop stops mentioning installation", async ({
  request,
  page,
}) => {
  await page.goto("/");
  const strip = page.getByRole("region", { name: "Our service" });
  await expect(strip.getByText("Installation", { exact: true })).toBeVisible();
  await publish(request, preset({ flags: { installation: false, shopper_dark_mode: false } }));
  await page.goto("/");
  await expect(strip.getByRole("listitem").first()).toBeVisible();
  await expect(strip.getByText("Installation", { exact: true })).toHaveCount(0);
});

test("shopper dark mode, when the shop allows it: follows the device, the switch is remembered", async ({
  request,
  page,
}) => {
  await publish(request, preset({ flags: { installation: true, shopper_dark_mode: true } }));
  await page.goto("/");
  const root = page.locator("html");
  await expect(root).toHaveAttribute("data-appearance", "system");
  const light = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);

  // The device prefers dark: the page is dark with no choice made.
  await page.emulateMedia({ colorScheme: "dark" });
  const dark = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(dark).not.toBe(light);
  const toggle = page.getByRole("switch", { name: "Dark mode" });
  await expect(toggle).toHaveAttribute("aria-checked", "true");

  // Keyboard: switch to light; the choice wins over the device and survives a reload.
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(root).toHaveAttribute("data-appearance", "light");
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await page.reload();
  await expect(root).toHaveAttribute("data-appearance", "light");
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(light);

  // Back to dark: readable (axe, incl. contrast) on the main page types, EN and বাংলা.
  await page.getByRole("switch", { name: "Dark mode" }).click();
  await expect(root).toHaveAttribute("data-appearance", "dark");
  for (const path of ["/", "/hikvision-ipc2102-4mp", "/cctv-camera/ip-camera", "/bn", "/cart"]) {
    await page.goto(path);
    await expect(root).toHaveAttribute("data-appearance", "dark");
    expect([path, await axeViolations(page)]).toEqual([path, []]);
  }
  // The checkout has no switch but keeps the choice.
  await page.goto("/checkout");
  await expect(root).toHaveAttribute("data-appearance", "dark");

  // Phones: the switch is in the menu.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/bn");
  await page.locator("header").getByRole("button", { name: "মেনু" }).click();
  const mobile = page.getByRole("dialog").getByRole("switch", { name: "ডার্ক মোড" });
  await expect(mobile).toHaveAttribute("aria-checked", "true");
  await mobile.click();
  await expect(root).toHaveAttribute("data-appearance", "light");
});
