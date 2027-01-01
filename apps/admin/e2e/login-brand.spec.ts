import { expect, test, type Page } from "@playwright/test";

// Issue 2369: the sign-in page shows the shop (GET /admin/login-brand) and one help line.
const fake = "http://127.0.0.1:4011";
const HELP =
  "Use the email your staff invite was sent to. Forgot your password? Press Reset on the sign-in page of the old admin. The new password works here too.";
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="40"><rect width="160" height="40" fill="black"/></svg>`;

async function fakePost(route: string, body: unknown) {
  await fetch(`${fake}${route}`, { method: "POST", body: JSON.stringify(body) });
}

/** A host the built client's image policy allows (its own domain), for the logo. */
async function shopHost(page: Page): Promise<string> {
  const policy = (await page.request.get("/login")).headers()["content-security-policy"] ?? "";
  const img = policy.split("; ").find((part) => part.startsWith("img-src ")) ?? "";
  const host = img.split(" ").find((s) => s.startsWith("https://") && !s.includes("*"));
  expect(host, img).toBeTruthy();
  return host!;
}

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("no logo: the shop's name, the heading and the help line", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByText("Test Shop", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
  await expect(page.getByText(HELP)).toBeVisible();
  await expect(page.getByRole("img")).toHaveCount(0);
});

test("the shop's logo, named by the shop, at 1440 and 390", async ({ page }) => {
  const host = await shopHost(page);
  await page.route(`${host}/brand/**`, (route) =>
    route.fulfill({ status: 200, contentType: "image/svg+xml", body: SVG }),
  );
  await fakePost("/fake/brand", {
    logo_url: `${host}/brand/logo-a.svg`,
    logo_dark_url: `${host}/brand/logo-a-dark.svg`,
  });
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto("/login");
    const logo = page.getByRole("img", { name: "Test Shop" });
    await expect(logo).toBeVisible();
    await expect
      .poll(() => logo.evaluate((el) => (el as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(0);
    await expect(page.getByText("Test Shop", { exact: true })).toHaveCount(0);
    await expect(page.getByText(HELP)).toBeVisible();
    await expect(page.getByLabel("Email")).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow, String(width)).toBe(false);
    await shot(page, `login-${width}`);
  }
});

test("a logo that does not load: the shop's name instead", async ({ page }) => {
  const host = await shopHost(page);
  await page.route(`${host}/brand/**`, (route) => route.abort());
  await fakePost("/fake/brand", {
    logo_url: `${host}/brand/logo-a.svg`,
    logo_dark_url: `${host}/brand/logo-a-dark.svg`,
  });
  await page.goto("/login");
  await expect(page.getByText("Test Shop", { exact: true })).toBeVisible();
  await expect(page.getByRole("img")).toHaveCount(0);
});

test("the API does not answer: the page works without the shop", async ({ page }) => {
  await fakePost("/fake/answer", { method: "GET", path: "/admin/login-brand", status: 500 });
  await page.goto("/login");
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
  await expect(page.getByText("Test Shop", { exact: true })).toHaveCount(0);
  await page.getByLabel("Email").fill("staff@example.com");
  await page.getByLabel("Password").fill("right-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening)$/ }),
  ).toBeVisible();
});
