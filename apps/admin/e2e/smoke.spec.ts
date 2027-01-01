import { existsSync, readdirSync, readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const fake = "http://127.0.0.1:4011";

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

async function reset() {
  await fetch(`${fake}/log/reset`, { method: "POST" });
}

async function log(): Promise<string[]> {
  const res = await fetch(`${fake}/log`);
  return (await res.json()) as string[];
}

// Home's title greets by the time of day (issue 2360, B01).
const home = (page: Page) =>
  page.getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening)$/ });
const access = (page: Page) => page.getByRole("region", { name: "Your access" });

async function signIn(page: Page, email: string, password: string) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test.beforeEach(reset);

test("a page without a session opens the login page", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("the rail stays on screen at tablet width", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto("/login");
  await signIn(page, "staff@example.com", "right-password");
  await expect(page.getByRole("link", { name: "Settings" })).toBeVisible();
  await expect(page.getByRole("link", { name: "SEO & growth" })).toBeVisible();
});

test("the keyboard passes the rail in one step, and the site editor keeps its own page", async ({
  page,
}) => {
  await page.goto("/login");
  await expect(page).toHaveTitle("Sign in · Admin");
  await signIn(page, "staff@example.com", "right-password");
  await expect(home(page)).toBeVisible();
  const rail = page.getByRole("navigation", { name: "Admin" });
  await expect(rail.getByRole("link", { name: "Site editor" })).toHaveAttribute(
    "href",
    "/site-editor",
  );
  // Content (CMS) is for a role that may see content (issue 590); this one may not.
  await expect(rail.getByRole("link", { name: /Content \(CMS\)/ })).toHaveCount(0);

  await page.goto("/orders");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await skip.press("Enter");
  await expect(page).toHaveURL(/#content$/);
  await expect(page.locator("#content")).toBeFocused();
});

test("with the CMS switched on, a content role reaches Payload from the rail (issue 590)", async ({
  page,
}) => {
  // The test server runs with COMPOSE_PROFILES naming `cms` (playwright.config.ts).
  await fetch(`${fake}/fake/me`, {
    method: "POST",
    body: JSON.stringify({
      role: "content_seo",
      permissions: ["content.view", "content.edit"],
      hidden_menu: [],
    }),
  });
  await page.goto("/login");
  await signIn(page, "staff@example.com", "right-password");
  await expect(home(page)).toBeVisible();
  const rail = page.getByRole("navigation", { name: "Admin" });
  const cms = rail.getByRole("link", { name: "Content (CMS) (opens in a new tab)" });
  await expect(cms).toHaveAttribute("href", /^https:\/\/admin\.[a-z0-9.-]+\/cms$/);
  await expect(cms).toHaveAttribute("target", "_blank");
  await expect(rail.getByRole("link", { name: "Site editor" })).toHaveAttribute(
    "href",
    "/site-editor",
  );
});

test("a page asks the API for the staff member once", async ({ page }) => {
  await page.goto("/login");
  await signIn(page, "staff@example.com", "right-password");
  await expect(access(page)).toContainText(/Role\s*Sales/);
  await reset();
  // The HTML only: the page's own script asks once more, through /api/admin.
  expect((await page.request.get("/")).status()).toBe(200);
  expect((await log()).filter((line) => line === "GET /admin/me/permissions")).toHaveLength(1);
});

test("the login page is usable on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
});

test("a wrong password uses one sentence and hides the API text", async ({ page }) => {
  await page.goto("/login");
  await signIn(page, "nobody@example.com", "not-the-password");
  // Next's route announcer is also role=alert, so match the sentence itself.
  await expect(page.getByText("Email or password is wrong.")).toBeVisible();
  await expect(page.getByText("does not exist")).toHaveCount(0);
});

test("staff can sign in, see their permissions, and sign out", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/login");
  await signIn(page, "staff@example.com", "right-password");
  await expect(home(page)).toBeVisible();
  await expect(page.getByRole("main").getByText("Signed in as sales")).toBeVisible();
  await expect(access(page)).toContainText(/Role\s*Sales/);
  await expect(page.getByRole("navigation", { name: "Admin" })).toBeVisible();
  await expect(page).toHaveTitle("Home · Admin");
  // Nothing is offered before it works: search (⌘K) and the account menu; no Copilot yet.
  // Home's Refresh reads its numbers again (issue 2360, B01).
  await expect(page.getByRole("button")).toHaveText([
    /^Search products or pages/,
    "Account",
    "Refresh",
  ]);
  await expect(page.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
  await page.getByRole("link", { name: "Automations" }).click();
  await expect(page.getByRole("heading", { name: "Automations", level: 1 })).toBeVisible();
  await expect(page).toHaveTitle("Automations · Admin");
  await expect(page.getByRole("link", { name: "Automations" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.getByRole("link", { name: "Home", exact: true }).click();
  await page.getByRole("button", { name: "Account" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  expect(await log()).toContain("DELETE /auth/session");
});

test("the form waits for the page's script and never puts its fields in the address", async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/login");
  await expect(page.getByRole("button", { name: "Sign in" })).toBeDisabled();
  await page.getByLabel("Email").fill("staff@example.com");
  await page.getByLabel("Password").fill("right-password");
  await page.getByLabel("Password").press("Enter");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.locator("form")).toHaveAttribute("method", "post");
  await context.close();
});

test("`next` always opens a page of this app", async ({ page }) => {
  await page.goto("/login?next=/%09/evil.example");
  await signIn(page, "staff@example.com", "right-password");
  await expect(home(page)).toBeVisible();
  await expect(page).toHaveURL("http://127.0.0.1:3101/");
  for (const next of [
    "/%09/evil.example",
    "/%0A/evil.example",
    "/.//evil.example",
    "%2F%2Fevil.example",
  ]) {
    await page.goto(`/login?next=${next}`);
    await expect(page).toHaveURL("http://127.0.0.1:3101/");
  }
});

test("sign-in and sign-out take JSON from this app's own pages only", async ({ request }) => {
  for (const path of ["/api/session", "/api/session/logout"]) {
    const refused: Record<string, string>[] = [
      { "content-type": "application/json" },
      { "content-type": "application/json", "sec-fetch-site": "same-site" },
      { "content-type": "text/plain; application/json", "sec-fetch-site": "same-origin" },
    ];
    for (const headers of refused) {
      const res = await request.post(path, { headers, data: "{}" });
      expect(res.status(), `${path} ${JSON.stringify(headers)}`).toBe(403);
    }
  }
  // Nothing reached the API's sign-in (issue 2418: other lines, like another run's health check,
  // are not this test's).
  expect((await log()).filter((line) => / \/auth\//.test(line))).toEqual([]);
});

test("a stale token is refreshed before the page loads", async ({ page, context }) => {
  await context.addCookies([
    {
      name: "__Host-tn_admin",
      value: token({ iat: Math.floor(Date.now() / 1000) - 300, actor_id: "user_1" }),
      // A __Host- cookie is set for a secure URL; Chromium sends it to http on 127.0.0.1 too.
      url: "https://127.0.0.1:3101",
      httpOnly: true,
      secure: true,
      sameSite: "Strict",
    },
  ]);
  await page.goto("/");
  await expect(home(page)).toBeVisible();
  expect(await log()).toContain("POST /auth/token/refresh");
});

test("a cookie that is not a token returns to login", async ({ page, context }) => {
  await context.addCookies([
    {
      name: "__Host-tn_admin",
      value: "not-a-token",
      // A __Host- cookie is set for a secure URL; Chromium sends it to http on 127.0.0.1 too.
      url: "https://127.0.0.1:3101",
      httpOnly: true,
      secure: true,
      sameSite: "Strict",
    },
  ]);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("every answer carries the admin's own security headers (issue 2308)", async ({ request }) => {
  for (const path of ["/login", "/", "/api/me", "/no-such-page"]) {
    const res = await request.get(path, { maxRedirects: 0 });
    const headers = res.headers();
    expect([path, headers["content-security-policy"]]).toEqual([
      path,
      expect.stringContaining("frame-ancestors 'none'"),
    ]);
    expect(headers["content-security-policy"]).not.toContain("unsafe-eval");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["referrer-policy"]).toBe("no-referrer");
    expect(headers["x-powered-by"]).toBeUndefined();
  }
});

test("product photos from the client's media host are allowed (issue 2308)", async ({
  request,
}) => {
  // The build bakes one client's domains in. test:e2e names it in CLIENT; CI's test:smoke starts
  // whatever the last client build left, so the policy must then hold exactly one client's hosts.
  const root = new URL("../../../clients/", import.meta.url);
  const domainsOf = (id: string) =>
    (JSON.parse(readFileSync(new URL(`${id}/client.json`, root), "utf8")) as { domains: string[] })
      .domains;
  const clients = readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(new URL(`${e.name}/client.json`, root)))
    .map((e) => e.name);
  const policy = (await request.get("/login")).headers()["content-security-policy"] ?? "";
  const img = policy.split("; ").find((part) => part.startsWith("img-src ")) ?? "";
  const allows = (id: string) =>
    domainsOf(id).every((d) => img.includes(` https://${d}`) && img.includes(` https://*.${d}`));
  const built = process.env.CLIENT ? [process.env.CLIENT] : clients.filter(allows);
  expect(built, img).toHaveLength(1);
  expect(allows(built[0]!), img).toBe(true);
  // No other client's host is allowed.
  for (const other of clients.filter((id) => id !== built[0])) {
    for (const d of domainsOf(other)) expect(img).not.toContain(d);
  }
});
