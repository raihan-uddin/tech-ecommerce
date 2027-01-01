import { expect, test, type BrowserContext, type Page } from "@playwright/test";

// Issue 2310: the pass-through to /admin/* and the screen states, on the fake API.
const fake = "http://127.0.0.1:4011";
const app = "http://127.0.0.1:3101";
const me = { role: "sales", permissions: ["orders.view", "catalogue.view"], hidden_menu: [] };

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

const staffToken = token({ iat: Math.floor(Date.now() / 1000), actor_id: "user_1" });

async function signedIn(context: BrowserContext) {
  await context.addCookies([
    {
      name: "__Host-tn_admin",
      value: staffToken,
      // A __Host- cookie is set for a secure URL; Chromium sends it to http on 127.0.0.1 too.
      url: app.replace("http:", "https:"),
      httpOnly: true,
      secure: true,
      sameSite: "Strict",
    },
  ]);
}

/**
 * The next answer the page's own request gets. The page's HTML asks the API once on the server
 * (smoke.spec.ts); `skip: 1` lets that one through, so the answer reaches the screen's request.
 */
async function answer(script: Record<string, unknown>) {
  await fetch(`${fake}/fake/answer`, {
    method: "POST",
    body: JSON.stringify({ method: "GET", path: "/admin/me/permissions", skip: 1, ...script }),
  });
}

/**
 * What reached the API on the paths these tests send to (issue 2418). Only those count: another
 * admin run's health check or a late read of Home's tiles is not something these tests sent.
 */
const SENT = /^[A-Z]+ \/admin\/(products\/|orders\/|order-queue\/|users|draft-orders|uploads)/;
// Any write counts too, wherever it went; the test helpers' own (/log, /fake) do not.
const WRITE = /^(POST|PUT|PATCH|DELETE) (?!\/log\b|\/fake\/)/;
async function sent(): Promise<string[]> {
  return ((await (await fetch(`${fake}/log`)).json()) as string[]).filter(
    (l) => SENT.test(l) || WRITE.test(l),
  );
}

async function seen(path: string): Promise<Record<string, string> | null> {
  return (await (await fetch(`${fake}/fake/headers?path=${path}`)).json()) as Record<
    string,
    string
  > | null;
}

async function openHome(page: Page) {
  await signedIn(page.context());
  await page.goto("/");
}

test.beforeEach(async () => {
  await fetch(`${fake}/log/reset`, { method: "POST" });
});

test("loading, then the data", async ({ page }) => {
  await answer({ status: 200, body: me, delayMs: 1500 });
  await openHome(page);
  await expect(page.getByRole("status").filter({ hasText: "Loading…" })).toBeAttached();
  await expect(page.getByRole("region", { name: "Your access" })).toContainText(/Role\s*Sales/);
  // Issue 2400: no count of permissions; the role's rights in plain words, on request.
  const access = page.getByRole("region", { name: "Your access" });
  await expect(access).not.toContainText("Permissions");
  const rights = access.getByRole("listitem");
  await expect(rights.first()).toBeHidden();
  await access.getByText("What you can do").click();
  await expect(rights).toHaveText(["View products and categories", "View orders"]);
});

test("empty", async ({ page }) => {
  await answer({ status: 200, body: { ...me, permissions: [] } });
  await openHome(page);
  await expect(page.getByRole("heading", { name: "No permissions yet" })).toBeVisible();
});

test("401: the cookie goes and the sign-in page says the session has ended", async ({ page }) => {
  await answer({ status: 401, body: { message: "Your session has ended. Sign in again." } });
  await openHome(page);
  await expect(page).toHaveURL(/\/login\?error=expired$/);
  await expect(page.getByText("Your session has ended. Sign in again.")).toBeVisible();
  expect((await page.context().cookies()).some((c) => c.name === "__Host-tn_admin")).toBe(false);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
});

test("403: the role does not allow this, naming no internals", async ({ page }) => {
  await answer({
    status: 403,
    body: {
      type: "not_allowed",
      message: "Your role (sales) does not allow this.",
      required: ["staff.manage"],
    },
  });
  await openHome(page);
  const alert = page.getByRole("alert").filter({ hasText: "Your role does not allow this" });
  await expect(alert).toBeVisible();
  await expect(alert).not.toContainText("sales");
  await expect(page.getByText("staff.manage")).toHaveCount(0);
  await expect(alert.getByRole("button")).toHaveCount(0);
});

test("409: changed meanwhile, then load again", async ({ page }) => {
  await answer({ status: 409, body: { message: "conflict" } });
  await openHome(page);
  await expect(page.getByText("Someone else changed this meanwhile")).toBeVisible();
  await page.getByRole("button", { name: "Load again" }).click();
  // The fake's own answer again.
  await expect(page.getByRole("region", { name: "Your access" })).toContainText(/Role\s*Sales/);
});

test("503: the shop's server does not answer, with Retry", async ({ page }) => {
  await answer({ status: 503, body: { message: "down" } });
  await openHome(page);
  await expect(page.getByText("The shop's server does not answer")).toBeVisible();
  await page.getByRole("button", { name: "Retry" }).click();
  // The fake's own answer again.
  await expect(page.getByRole("region", { name: "Your access" })).toContainText(/Role\s*Sales/);
});

test("no answer at all is the same state", async ({ page }) => {
  await answer({ close: true });
  await openHome(page);
  await expect(page.getByText("The shop's server does not answer")).toBeVisible();
});

test("an allowed path gets the API's answer, with the staff token added on the server", async ({
  page,
}) => {
  await signedIn(page.context());
  const res = await page.request.get(
    "/api/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B?fields=id",
    {
      headers: {
        "sec-fetch-site": "same-origin",
        cookie: `__Host-tn_admin=${staffToken}; other=browser`,
      },
    },
  );
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ product: { id: "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B" } });
  expect(res.headers()["set-cookie"]).toBeUndefined();
  const headers = await seen("/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B");
  expect(headers?.authorization).toBe(`Bearer ${staffToken}`);
  // The browser's cookies never reach the API.
  expect(headers?.cookie).toBeUndefined();
  expect(headers?.origin).toBeUndefined();
});

test("outside the allow-list, or from another site: 403 and nothing sent", async ({ page }) => {
  await signedIn(page.context());
  const own = { "sec-fetch-site": "same-origin" };
  const refused: [string, Record<string, string>][] = [
    ["/api/admin/order-queue/export", own],
    // The invoice (issue 2406) is the only file route; another file of the order is not.
    ["/api/admin/orders/order_01JG3Z8Q4W5E6R7T8Y9W0V1000/label.pdf", own],
    ["/api/admin/orders/order_01JG3Z8Q4W5E6R7T8Y9W0V1000/invoice.pdf", {}],
    ["/api/admin/draft-orders", own],
    ["/api/admin/users/me", own],
    ["/api/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B/../../users", own],
    ["/api/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B%2F..%2F..%2Fusers", own],
    ["/api/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B", { "sec-fetch-site": "same-site" }],
    ["/api/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B", { "sec-fetch-site": "cross-site" }],
    ["/api/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B", {}],
  ];
  for (const [path, headers] of refused) {
    const res = await page.request.get(path, { headers });
    expect(res.status(), `${path} ${JSON.stringify(headers)}`).toBe(403);
  }
  const write = await page.request.post("/api/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B", {
    headers: { "sec-fetch-site": "cross-site", "content-type": "application/json" },
    data: { title: "x" },
  });
  expect(write.status()).toBe(403);
  expect(await sent()).toEqual([]);
});

test("writes are JSON; only the upload takes a file", async ({ page }) => {
  await signedIn(page.context());
  const own = { "sec-fetch-site": "same-origin" };
  const json = await page.request.post("/api/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B", {
    headers: { ...own, "content-type": "application/json" },
    data: { title: "New name" },
  });
  expect(json.status()).toBe(200);
  expect(await json.json()).toEqual({
    product: { id: "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B", title: "New name" },
  });

  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );
  const file = { name: "a.png", mimeType: "image/png", buffer: png };
  const upload = await page.request.post("/api/admin/uploads", {
    headers: own,
    multipart: { files: file },
  });
  expect(upload.status()).toBe(200);
  expect((await seen("/admin/uploads"))?.["content-type"]).toMatch(
    /^multipart\/form-data; boundary=/,
  );

  await fetch(`${fake}/log/reset`, { method: "POST" });
  const notJson = await page.request.post("/api/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B", {
    headers: { ...own, "content-type": "text/plain" },
    data: '{"title":"x"}',
  });
  expect(notJson.status()).toBe(415);
  const fileElsewhere = await page.request.post(
    "/api/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B",
    {
      headers: own,
      multipart: { files: file },
    },
  );
  expect(fileElsewhere.status()).toBe(415);
  expect(await sent()).toEqual([]);
});

test("without a session nothing is sent", async ({ request }) => {
  const res = await request.get("/api/admin/products/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B", {
    headers: { "sec-fetch-site": "same-origin" },
  });
  expect(res.status()).toBe(401);
  expect(await sent()).toEqual([]);
});
