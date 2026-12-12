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
