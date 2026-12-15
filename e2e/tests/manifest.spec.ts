import { expect, test } from "@playwright/test";

// Per-client web app manifest (issue 705): name from client.json, colours from the theme tokens,
// icons from the client's brand folder. The values are not repeated here: the page's own links
// and the manifest must agree.
test("manifest.webmanifest is linked, valid and reachable icons", async ({ page, request }) => {
  await page.goto("/");
  const link = page.locator('link[rel="manifest"]');
  await expect(link).toHaveAttribute("href", "/manifest.webmanifest");
  const res = await request.get("/manifest.webmanifest");
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("manifest+json");
  const m = await res.json();
  expect(m.name).toBeTruthy();
  expect(m.short_name).toBeTruthy();
  expect(m.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
  expect(m.background_color).toMatch(/^#[0-9a-f]{6}$/i);
  expect(m.icons.length).toBeGreaterThan(0);
  for (const icon of m.icons as { src: string; type: string }[]) {
    const r = await request.get(icon.src);
    expect(r.status(), icon.src).toBe(200);
    expect(r.headers()["content-type"]).toContain(icon.type);
  }
  // The page's title carries the same name.
  await expect(page).toHaveTitle(new RegExp(m.name));
});

// Lighthouse PWA audits themed-omnibox and maskable-icon (issue 1263).
test("theme-color meta matches the manifest and the maskable icon is a 512 px PNG", async ({
  page,
  request,
}) => {
  await page.goto("/");
  const m = await (await request.get("/manifest.webmanifest")).json();
  const meta = page.locator('meta[name="theme-color"]');
  await expect(meta.first()).toHaveAttribute("content", /^#[0-9a-f]{6}$/i);
  // One value, or a light and a dark one; the default (light, or no media) is the manifest's.
  const light = page.locator(
    'meta[name="theme-color"]:not([media]), meta[name="theme-color"][media*="light"]',
  );
  await expect(light).toHaveAttribute("content", m.theme_color);

  const maskable = (m.icons as { src: string; sizes: string; purpose?: string }[]).filter((i) =>
    i.purpose?.split(" ").includes("maskable"),
  );
  expect(maskable.map((i) => i.sizes)).toContain("512x512");
  const icon = maskable.find((i) => i.sizes === "512x512")!;
  const res = await request.get(icon.src);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("image/png");
  // PNG IHDR: width and height are big-endian at bytes 16 and 20.
  const png = await res.body();
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([512, 512]);
});
