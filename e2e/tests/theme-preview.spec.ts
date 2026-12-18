import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

// Admin-only theme preview (issue 358): the preview link shows the saved draft to that browser
// only, with the bar, never cached or indexed; every other browser keeps the live look; Exit
// ends it. Only the mock's draft changes (not the live theme), so this runs with the others.
test.skip(
  !process.env.E2E_BASE_URL || !process.env.E2E_MOCK || !process.env.CLIENT,
  "needs E2E_BASE_URL, E2E_MOCK=1 and CLIENT",
);

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
/** The start-link token the mock exchanges for a session (e2e/mock/store-api.ts). */
const LINK = `e2e-link.${"L".repeat(43)}`;
/** The session token it gives back: only ever in the cookie. */
const SESSION = `e2e-preview.${"A".repeat(43)}`;

/** The client's palettes: the first is the one the shop is built with. */
function palettes(): string[] {
  const file = new URL(`../../clients/${process.env.CLIENT}/theme.json`, import.meta.url);
  return (JSON.parse(readFileSync(file, "utf8")) as { themes: { id: string }[] }).themes.map(
    (t) => t.id,
  );
}

test("the draft for the previewing browser only, never cached; Exit ends it", async ({
  page,
  browser,
  request,
}) => {
  const [built, other] = palettes();
  test.skip(!other, "the client has one palette");
  await request.post(`${MOCK}/__mock/theme-draft`, {
    data: { palette: other, hero: "a", flags: { installation: true, shopper_dark_mode: false } },
  });

  // A forged link: refused, nothing set.
  const bad = await request.get(`/api/theme-preview?token=e2e-preview.${"B".repeat(43)}`, {
    maxRedirects: 0,
  });
  expect(bad.status()).toBe(401);

  // A session token is no link: refused too.
  const notLink = await request.get(`/api/theme-preview?token=${SESSION}`, { maxRedirects: 0 });
  expect(notLink.status()).toBe(401);

  const start = await page.goto(`/api/theme-preview?token=${LINK}`);
  expect(start?.ok()).toBe(true);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator("html")).toHaveAttribute("data-theme", other!);
  const bar = page.getByRole("status").filter({ hasText: /unpublished theme|অপ্রকাশিত/ });
  await expect(bar).toBeVisible();
  const cookies = await page.context().cookies();
  // The cookie holds the session token, never the link's.
  expect(cookies.find((c) => c.name === "tn_theme_preview")).toMatchObject({
    value: SESSION,
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
  });
  const res = await page.request.get("/");
  expect(res.headers()["cache-control"]).toContain("no-store");
  expect(res.headers()["cache-control"]).toContain("private");
  expect(res.headers()["x-robots-tag"]).toContain("noindex");

  // Another browser (a customer) at the same moment: the live look, no bar.
  const customer = await browser.newContext();
  const shopper = await customer.newPage();
  await shopper.goto("/");
  await expect(shopper.locator("html")).toHaveAttribute("data-theme", built!);
  await expect(shopper.getByText(/unpublished theme/)).toHaveCount(0);
  await customer.close();

  // Exit: back to the live look, cookie gone.
  await bar.getByRole("link").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", built!);
  await expect(page.getByText(/unpublished theme/)).toHaveCount(0);
  expect((await page.context().cookies()).some((c) => c.name === "tn_theme_preview")).toBe(false);

  await request.post(`${MOCK}/__mock/theme-draft`);
});
