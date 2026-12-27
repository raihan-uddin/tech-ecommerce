import { expect, test, type APIRequestContext } from "@playwright/test";
import { axeViolations, newCustomer, publishTheme } from "./helpers.ts";

// Read-only shared package link /b/{code} (issue 600; Figma P-11 244:14114) against the mock's
// share routes (e2e/mock/builder.ts, the backend contract of src/lib/builder/share.ts): the
// package with today's prices and the date it was shared, the banner when a price moved since,
// the flag (with a swap) for a part that sold out since, the actions, noindex, 404 for an unknown
// code and while the builder is off, and Share on the saved packages page. Runs alone (project
// "builder-share"): it switches the package builder on for the whole shop.

const SECRET = process.env.REVALIDATE_SECRET;
test.skip(
  !process.env.E2E_BASE_URL || !process.env.E2E_MOCK || !SECRET,
  "needs E2E_BASE_URL, E2E_MOCK=1 and REVALIDATE_SECRET",
);
test.describe.configure({ mode: "serial" });

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const PASSWORD = `camera-${"pass"}1`;
/** An `ok` package in the mock builder: prod_2 indoors, prod_3 outdoors, 8-port recorder, 1 TB. */
const OK = { answers: { place: "home", cameras: { indoor: 2, outdoor: 2 } } };
/** The mock's 1 TB disk (fixture index 10) and its indoor camera (prod_2, index 2). */
const DISK = 10;
const INDOOR_CAMERA = "prod_2";
const taka = (n: number) => `৳${new Intl.NumberFormat("en-IN").format(n)}`;

type Share = {
  shared: { lines: { role: string; title: string; unit_price: number; mount?: string }[] };
};

async function share(request: APIRequestContext, req: object = OK) {
  const res = await request.post(`${MOCK}/store/builder/cctv/share`, { data: { request: req } });
  expect(res.status()).toBe(201);
  return ((await res.json()) as { code: string }).code;
}

const view = async (request: APIRequestContext, code: string) =>
  (
    (await (await request.get(`${MOCK}/store/builder/cctv/share/${code}`)).json()) as {
      share: Share;
    }
  ).share;

test.afterAll(async ({ request }) => {
  await request.post(`${MOCK}/__mock/builder-price`);
  await request.post(`${MOCK}/__mock/stock?product=${INDOOR_CAMERA}`);
  await publishTheme(request, null);
});

/**
 * The page reads the builder switch from the theme, which is served stale once while it refreshes
 * after a publish (issue 1454): ask until the page answers with the new switch.
 */
const settled = (request: APIRequestContext, path: string, status: number) =>
  expect.poll(async () => (await request.get(path)).status(), { message: path }).toBe(status);

test("builder off: a shared link is a 404", async ({ page, request }) => {
  await publishTheme(request, { flags: { package_builder: true } });
  const code = await share(request);
  await publishTheme(request, null);
  await settled(request, `/b/${code}`, 404);
  expect((await page.goto(`/b/${code}`))?.status()).toBe(404);
});

test.describe("builder on", () => {
  test.beforeAll(async ({ request }) => {
    await publishTheme(request, { flags: { package_builder: true } });
    await settled(request, `/b/${await share(request)}`, 200);
  });

  test("the package with today's prices, the date shared, the actions; noindex", async ({
    page,
    request,
  }) => {
    const code = await share(request);
    const res = await page.goto(`/b/${code}`);
    expect(res?.status()).toBe(200);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    const main = page.locator("main");
    await expect(main.getByText("Shared CCTV package", { exact: true })).toBeVisible();
    await expect(main.getByRole("heading", { level: 1 })).toHaveText(
      "CCTV package · Home / flat · 4 cameras",
    );
    await expect(main.getByTestId("shared-on")).toContainText("prices below are today's prices");
    await expect(main.getByTestId("share-line").first()).toBeVisible();
    await expect(main.getByTestId("share-all-good")).toHaveText(
      "Everything is still compatible and in stock.",
    );
    await expect(main.getByTestId("share-price-banner")).toHaveCount(0);
    await expect(main.getByTestId("share-stock-flag")).toHaveCount(0);
    // Nothing about who shared it.
    await expect(main).not.toContainText("@");

    await expect(main.getByRole("button", { name: "Add all to cart" })).toBeVisible();
    expect(
      await main.getByRole("link", { name: "Open & change in builder" }).getAttribute("href"),
    ).toMatch(/^\/package-builder\/cctv\?p=/);
    expect(
      await main.getByRole("link", { name: "Download PDF quote" }).getAttribute("href"),
    ).toMatch(/^\/api\/builder\/quote\?locale=en&p=/);
    expect(await axeViolations(page)).toEqual([]);

    // Add all to cart: the package goes into the cart as one group.
    await main.getByRole("button", { name: "Add all to cart" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
  });

  test("a price that moved since sharing shows the banner, from and to", async ({
    page,
    request,
  }) => {
    const code = await share(request);
    const disk = (await view(request, code)).shared.lines.find((l) => l.role === "disk")!;
    await request.post(`${MOCK}/__mock/builder-price`, {
      data: { index: DISK, price: disk.unit_price + 200 },
    });
    try {
      await page.goto(`/b/${code}`);
      await expect(page.getByTestId("share-price-banner")).toHaveText(
        `1 price changed since it was shared: ${disk.title} ${taka(disk.unit_price)} → ${taka(
          disk.unit_price + 200,
        )}. Everything is still compatible and in stock.`,
      );
    } finally {
      await request.post(`${MOCK}/__mock/builder-price`);
    }
  });

  test("a part out of stock since sharing is flagged with a swap", async ({ page, request }) => {
    const code = await share(request);
    const camera = (await view(request, code)).shared.lines.find(
      (l) => l.role === "camera" && l.mount === "indoor",
    )!;
    await request.post(`${MOCK}/__mock/stock?product=${INDOOR_CAMERA}&state=out`);
    try {
      await page.goto(`/b/${code}`);
      const flag = page.getByTestId("share-stock-flag");
      await expect(flag).toHaveCount(1);
      await expect(flag).toContainText(`${camera.title} is out of stock now.`);
      await expect(flag).toContainText("We suggest");
      await expect(page.getByTestId("share-all-good")).toHaveCount(0);
    } finally {
      await request.post(`${MOCK}/__mock/stock?product=${INDOOR_CAMERA}`);
    }
  });

  test("an unknown or malformed code is a 404, never cached", async ({ page }) => {
    for (const path of [`/b/${"A".repeat(22)}`, "/b/not-a-code", `/bn/b/${"A".repeat(22)}`]) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(404);
      expect(res?.headers()["x-nextjs-cache"], path).toBeUndefined();
      // Neither the browser nor the edge keeps it: a link can stop or come back (issue 1786).
      expect(res?.headers()["cache-control"], path).toMatch(/no-store/);
      expect(res?.headers()["cloudflare-cdn-cache-control"], path).toBeUndefined();
      await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute(
        "content",
        /noindex/,
      );
    }
  });

  test("a dead link says so, with the phone number and two ways on; its code is not reported", async ({
    page,
    request,
  }) => {
    const reports: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/api/not-found")) reports.push(r.url());
    });
    const code = await share(request);
    const alive = await page.goto(`/b/${code}`);
    expect(alive?.headers()["cache-control"]).toMatch(/no-store/);
    for (const [prefix, title, build, quotations] of [
      ["", "This package link does not work any more", "Make a package", "My quotations"],
      ["/bn", "এই প্যাকেজের লিংকটি আর কাজ করছে না", "প্যাকেজ তৈরি করুন", "আমার কোটেশন"],
    ] as const) {
      await page.goto(`${prefix}/b/${"A".repeat(22)}`);
      const main = page.locator("main");
      await expect(main.getByRole("heading", { level: 1 })).toHaveText(title);
      await expect(main.locator('a[href^="tel:"]')).toBeVisible();
      await expect(main.getByRole("link", { name: build })).toHaveAttribute(
        "href",
        `${prefix}/package-builder`,
      );
      await expect(main.getByRole("link", { name: quotations })).toHaveAttribute(
        "href",
        `${prefix}/account/quotations`,
      );
      const size = page.viewportSize()!;
      await page.setViewportSize({ width: 360, height: 740 });
      await expect(main.getByRole("link", { name: quotations })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        360,
      );
      await page.setViewportSize(size);
    }
    expect(reports).toEqual([]);
  });

  test("বাংলা: the same page in Bangla, with Latin digits", async ({ page, request }) => {
    const code = await share(request);
    await page.goto(`/bn/b/${code}`);
    const main = page.locator("main");
    await expect(main.getByRole("heading", { level: 1 })).toHaveText(
      "সিসিটিভি প্যাকেজ · বাসা / ফ্ল্যাট · 4টি ক্যামেরা",
    );
    await expect(main.getByRole("button", { name: "সব কার্টে যোগ করুন" })).toBeVisible();
    await expect(main).not.toContainText(/[০-৯]/);
  });

  test("Share on a saved package opens its link, which names no customer", async ({
    page,
    request,
  }) => {
    const phone = `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
    const token = await newCustomer(request, phone);
    const saved = await request.post(`${MOCK}/store/customers/me/packages`, {
      headers: { authorization: `Bearer ${token}` },
      data: { name: "Shop kit", request: OK },
    });
    expect(saved.status()).toBe(201);
    await page.goto(`/account/login?next=${encodeURIComponent("/account/packages")}`);
    await page.getByRole("textbox", { name: "Mobile number" }).fill(phone);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL((u) => u.pathname === "/account/packages");
    await page.getByRole("button", { name: "Share Shop kit as a read-only link" }).click();
    await page.waitForURL((u) => /^\/b\/[A-Za-z0-9_-]{22}$/.test(u.pathname));
    const main = page.locator("main");
    await expect(main.getByRole("heading", { level: 1 })).toHaveText(
      "CCTV package · Home / flat · 4 cameras",
    );
    for (const personal of ["Karim", "Ahmed", "Shop kit", phone]) {
      await expect(main).not.toContainText(personal);
    }
  });

  test("mobile width: no sideways scroll", async ({ page, request }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto(`/b/${await share(request)}`);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  });
});
