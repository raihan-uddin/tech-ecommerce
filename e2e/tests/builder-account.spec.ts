import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { axeViolations, newCustomer, publishTheme } from "./helpers.ts";

// Saved Packages (F-30) and quotations (F-33) in the account (issue 925) against the mock's
// builder-account routes (e2e/mock/builder-account.ts, the backend contract of issues 225 and
// 607). Off: no page, no menu entry, no quotations table. On: list priced again with the change
// since saved, Edit in the builder, Rename, Delete, Get Quote, the PDF, Accept at today's prices
// (with the price-changed confirmation), expired and cancelled quotes, and the "could not load"
// fallback for a failed or stalled read. Runs alone (project "builder-account"): it switches the
// package builder on for the whole shop.

const SECRET = process.env.REVALIDATE_SECRET;
test.skip(
  !process.env.E2E_BASE_URL || !process.env.E2E_MOCK || !SECRET,
  "needs E2E_BASE_URL, E2E_MOCK=1 and REVALIDATE_SECRET",
);
test.describe.configure({ mode: "serial" });

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const PASSWORD = `camera-${"pass"}1`;
const newPhone = () => `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
const as = (token: string) => ({ authorization: `Bearer ${token}` });
/** An `ok` package in the mock builder, and one it cannot complete (no camera in stock). */
const OK = { answers: { place: "home", cameras: { indoor: 2, outdoor: 2 } } };
const INCOMPLETE = { answers: { place: "other", cameras: { indoor: 1, outdoor: 0 } } };

async function save(request: APIRequestContext, token: string, name: string, req: object) {
  const res = await request.post(`${MOCK}/store/customers/me/packages`, {
    headers: as(token),
    data: { name, request: req },
  });
  expect(res.status()).toBe(201);
  return ((await res.json()) as { package: { id: string; current: { total: number } } }).package;
}

async function signIn(page: Page, phone: string, next: string, bn = false) {
  await page.goto(`${bn ? "/bn" : ""}/account/login?next=${encodeURIComponent(next)}`);
  await page.getByRole("textbox", { name: bn ? "মোবাইল নম্বর" : "Mobile number" }).fill(phone);
  await page.getByLabel(bn ? "পাসওয়ার্ড" : "Password").fill(PASSWORD);
  await page.getByRole("button", { name: bn ? "লগইন" : "Sign in", exact: true }).click();
  await page.waitForURL((u) => u.pathname === next, { waitUntil: "domcontentloaded" });
}

const fail = (request: APIRequestContext, mode: "error" | "timeout" | null) =>
  request.post(`${MOCK}/__mock/builder-account/fail`, { data: { mode } });

const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );

test.afterAll(async ({ request }) => {
  await fail(request, null);
  await publishTheme(request, null);
});

test("builder off: no Saved Packages page or menu entry, no quotations table", async ({
  page,
  request,
}) => {
  await publishTheme(request, null);
  const phone = newPhone();
  await newCustomer(request, phone);
  await signIn(page, phone, "/account/quotations");
  const main = page.locator("main");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("Quotations");
  await expect(main.getByRole("link", { name: "Saved Packages" })).toHaveCount(0);
  await expect(main.getByRole("heading", { name: "Your quotations" })).toHaveCount(0);
  expect((await page.goto("/account/packages"))?.status()).toBe(404);
});

test.describe("builder on", () => {
  test.beforeAll(async ({ request }) => {
    await publishTheme(request, { flags: { package_builder: true } });
  });

  test("saved packages: priced again, change since saved, Edit, Rename and Delete", async ({
    page,
    request,
  }) => {
    const phone = newPhone();
    const token = await newCustomer(request, phone);
    const home = await save(request, token, "Home 4-camera kit", OK);
    await save(request, token, "Warehouse draft", INCOMPLETE);
    // Saved ৳200 dearer than today's price: "↓ ৳200 since saved".
    await request.post(`${MOCK}/__mock/packages/${home.id}`, {
      data: { total_at_save: home.current.total + 200 },
    });

    await signIn(page, phone, "/account/packages");
    const main = page.locator("main");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await expect(main.getByRole("heading", { level: 1 })).toHaveText("Saved Packages");
    // Figma's menu order: Wishlist, Saved Packages, Price & Stock Alerts.
    const menu = main.getByRole("navigation", { name: "Account menu" });
    await expect(menu.getByRole("link", { name: "Saved Packages" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    const rows = main.getByTestId("package-row");
    await expect(rows).toHaveCount(2);
    const draft = rows.filter({ hasText: "Warehouse draft" });
    const kit = rows.filter({ hasText: "Home 4-camera kit" });
    await expect(kit.getByTestId("package-status")).toHaveText("All compatible");
    await expect(kit.getByTestId("package-delta")).toHaveText("↓ ৳200 since saved");
    await expect(draft.getByTestId("package-status")).toHaveText("Draft");
    // A draft cannot be quoted or ordered.
    await expect(draft.getByRole("button", { name: /^Get Quote for/ })).toHaveCount(0);

    // Edit: the builder on Review with the saved answers.
    const edit = await kit
      .getByRole("link", { name: "Edit Home 4-camera kit in the builder" })
      .getAttribute("href");
    expect(edit).toMatch(/^\/package-builder\/cctv\?p=/);
    const state = JSON.parse(
      Buffer.from(new URL(edit!, "https://x.test").searchParams.get("p")!, "base64url").toString(),
    ) as { step: number; answers: unknown };
    expect(state.step).toBe(7);
    expect(state.answers).toMatchObject(OK.answers);

    // Rename.
    await kit.getByText("Rename", { exact: true }).click();
    await kit.getByLabel("Package name").fill("Home kit, front door");
    await kit.getByRole("button", { name: "Save" }).click();
    await expect(main.getByRole("status")).toHaveText("Package renamed.");
    await expect(rows.filter({ hasText: "Home kit, front door" })).toHaveCount(1);

    // Delete, after the inline confirmation.
    await draft.getByRole("button", { name: "Delete Warehouse draft" }).click();
    await draft
      .getByTestId("package-delete-confirm")
      .getByRole("button", { name: "Delete" })
      .click();
    await expect(main.getByRole("status")).toHaveText("Package deleted.");
    await expect(rows).toHaveCount(1);

    expect(await axeViolations(page)).toEqual([]);
    await page.setViewportSize({ width: 390, height: 844 });
    await noOverflow(page);
  });

  test("Get Quote, PDF, Accept at today's prices after the price-changed confirmation", async ({
    page,
    request,
    browser,
  }) => {
    const phone = newPhone();
    const token = await newCustomer(request, phone);
    await save(request, token, "Office cameras", OK);
    await signIn(page, phone, "/account/packages");
    const main = page.locator("main");
    await main.getByRole("button", { name: "Get Quote for Office cameras" }).click();
    await page.waitForURL((u) => u.pathname === "/account/quotations");
    await expect(main.getByRole("status")).toHaveText(
      /^Quotation Q-\d{4}-\d{5} is ready\. Download the PDF or accept it below\.$/,
    );
    await expect(
      main.getByText(/Accept puts the package in your cart at today's prices/),
    ).toBeVisible();
    const row = main.getByTestId("quotation-row");
    await expect(row).toHaveCount(1);
    await expect(row.getByTestId("quotation-status")).toHaveText("Quoted");
    await expect(row).toContainText(/Accept by [A-Z][a-z]+ \d{1,2}, \d{4}/);
    await expect(row).toContainText("Office cameras");

    // The PDF comes through the storefront with the session (never a storage link).
    const pdfLink = row.getByRole("link", { name: /^Download PDF of quotation Q-/ });
    const pdfHref = await pdfLink.getAttribute("href");
    expect(pdfHref).toMatch(/^\/api\/account\/quotations\/[\w-]+\/pdf$/);
    const pdf = await page.request.get(pdfHref!);
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()["content-type"]).toBe("application/pdf");
    expect(pdf.headers()["cache-control"]).toContain("no-store");
    expect((await request.get(pdfHref!)).status()).toBe(401);

    // Another customer: A's PDF is a 404, and an Accept aimed at A's quotation says "gone".
    const { quotations: own } = (await (
      await request.get(`${MOCK}/store/customers/me/quotations`, { headers: as(token) })
    ).json()) as { quotations: { id: string }[] };
    const other = await browser.newContext();
    try {
      const b = await other.newPage();
      const phoneB = newPhone();
      const tokenB = await newCustomer(request, phoneB);
      const pkgB = await save(request, tokenB, "B kit", OK);
      await request.post(`${MOCK}/store/customers/me/packages/${pkgB.id}/quote`, {
        headers: as(tokenB),
        data: { locale: "en" },
      });
      await signIn(b, phoneB, "/account/quotations");
      expect((await b.request.get(`/api/account/quotations/${own[0]!.id}/pdf`)).status()).toBe(404);
      // B's own Accept form, pointed at A's quotation (what a tampered request would send).
      const form = b.locator("main").getByTestId("quotation-row").locator("form").first();
      await form.locator('input[name="id"]').evaluate((el, id) => {
        (el as HTMLInputElement).value = id;
      }, own[0]!.id);
      await form.getByRole("button").click();
      await expect(b.locator("main").getByRole("status")).toHaveText(
        "That item is no longer there. The list below is up to date.",
      );
    } finally {
      await other.close();
    }

    // Today's price differs: the page shows both totals and asks before accepting.
    const { quotations } = (await (
      await request.get(`${MOCK}/store/customers/me/quotations`, { headers: as(token) })
    ).json()) as { quotations: { id: string; total: number }[] };
    const q = quotations[0]!;
    await request.post(`${MOCK}/__mock/quotations/${q.id}`, {
      data: { today_total: q.total + 500 },
    });
    await row.getByRole("button", { name: /^Accept & Order quotation Q-/ }).click();
    const confirm = main.getByTestId("price-confirm");
    await expect(confirm).toBeVisible();
    const fmt = (n: number) => `৳${n.toLocaleString("en-IN")}`;
    await expect(confirm).toContainText(`Quoted ${fmt(q.total)}, today ${fmt(q.total + 500)}`);
    await confirm.getByRole("button", { name: `Accept at ${fmt(q.total + 500)}` }).click();
    await page.waitForURL((u) => u.pathname === "/cart");

    await page.goto("/account/quotations");
    await expect(main.getByTestId("quotation-status")).toHaveText("Accepted");
    await expect(main.getByRole("button", { name: /^Accept & Order quotation/ })).toHaveCount(0);
    // The package says so too.
    await page.goto("/account/packages");
    await expect(main.getByTestId("package-row")).toContainText(/Quote Q-\d{4}-\d{5} accepted/);
  });

  test("Add to Cart: a double click adds the package once", async ({ page, request }) => {
    const phone = newPhone();
    const token = await newCustomer(request, phone);
    await save(request, token, "Garage kit", OK);
    await signIn(page, phone, "/account/packages");
    await page.locator("main").getByRole("button", { name: "Add to Cart: Garage kit" }).dblclick();
    await page.waitForURL((u) => u.pathname === "/cart");
    const cartId = (await page.context().cookies()).find((c) => c.name === "tn_cart")?.value;
    const { cart } = (await (await request.get(`${MOCK}/store/carts/${cartId}`)).json()) as {
      cart: { items: { metadata?: { package?: { id?: string } } | null }[] };
    };
    const ids = new Set(cart.items.map((i) => i.metadata?.package?.id).filter(Boolean));
    expect(ids.size).toBe(1);
  });

  test("expired and cancelled quotations: shown as such, no Accept", async ({ page, request }) => {
    const phone = newPhone();
    const token = await newCustomer(request, phone);
    const ids: string[] = [];
    for (const name of ["First kit", "Second kit"]) {
      const pkg = await save(request, token, name, OK);
      const res = await request.post(`${MOCK}/store/customers/me/packages/${pkg.id}/quote`, {
        headers: as(token),
        data: { locale: "en" },
      });
      ids.push(((await res.json()) as { quotation: { id: string } }).quotation.id);
    }
    await request.post(`${MOCK}/__mock/quotations/${ids[0]}`, { data: { expired: true } });
    await request.post(`${MOCK}/__mock/quotations/${ids[1]}`, { data: { status: "cancelled" } });
    await signIn(page, phone, "/account/quotations");
    const main = page.locator("main");
    await expect(
      main.locator('[data-testid="quotation-row"][data-status="expired"]'),
    ).toContainText(/Expired.*Expired [A-Z][a-z]+ \d{1,2}, \d{4}/);
    await expect(
      main
        .locator('[data-testid="quotation-row"][data-status="cancelled"]')
        .getByTestId("quotation-status"),
    ).toHaveText("Cancelled");
    await expect(main.getByRole("button", { name: /^Accept & Order quotation/ })).toHaveCount(0);
  });

  test("a failed or stalled read: the pages say so, requests still show", async ({
    page,
    request,
  }) => {
    const phone = newPhone();
    const token = await newCustomer(request, phone);
    await save(request, token, "Kept kit", OK);
    await signIn(page, phone, "/account/packages");
    const main = page.locator("main");
    try {
      await fail(request, "error");
      await page.goto("/account/packages");
      await expect(main.getByTestId("packages-unavailable")).toHaveText(
        "We couldn't load this list. Please try again in a moment.",
      );
      await page.goto("/account/quotations");
      await expect(main.getByTestId("quotations-unavailable")).toBeVisible();
      await expect(main.getByRole("heading", { name: "Your requests" })).toBeVisible();

      // A read that never answers gives up after 5 seconds instead of holding the page.
      await fail(request, "timeout");
      const started = Date.now();
      await page.goto("/account/packages");
      await expect(main.getByTestId("packages-unavailable")).toBeVisible();
      expect(Date.now() - started).toBeLessThan(7_500);
    } finally {
      await fail(request, null);
    }
    await page.goto("/account/packages");
    await expect(main.getByTestId("package-row")).toHaveCount(1);
  });

  // The saved-package card next to recently viewed on the empty cart (issue 1072).
  test("empty cart: the latest saved package card, with Open in builder and All saved packages", async ({
    page,
    request,
  }) => {
    const phone = newPhone();
    const token = await newCustomer(request, phone);
    await save(request, token, "Older kit", OK);
    const latest = await save(request, token, "Shop front kit", OK);
    await signIn(page, phone, "/cart");
    const card = page.getByTestId("saved-package-card");
    await expect(card.getByRole("heading", { name: "Your saved package" })).toBeVisible();
    await expect(card).toContainText("Shop front kit");
    await expect(card).not.toContainText("Older kit");
    await expect(card.getByTestId("saved-package-status")).toHaveText("All compatible");
    await expect(card).toContainText(`৳${latest.current.total.toLocaleString("en-IN")}`);
    await expect(card.getByRole("link", { name: "All saved packages" })).toHaveAttribute(
      "href",
      "/account/packages",
    );
    const open = await card.getByRole("link", { name: "Open in builder" }).getAttribute("href");
    expect(open).toMatch(/^\/package-builder\/cctv\?p=/);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(card.getByRole("link", { name: "Open in builder" })).toBeVisible();
    await noOverflow(page);
  });

  test("empty cart: no card without a package, signed out, or when the read fails or stalls", async ({
    page,
    request,
  }) => {
    const card = page.getByTestId("saved-package-card");
    await page.goto("/cart");
    await expect(page.locator("main").getByRole("heading", { level: 1 })).toBeVisible();
    await expect(card).toHaveCount(0);

    const phone = newPhone();
    const token = await newCustomer(request, phone);
    await signIn(page, phone, "/cart");
    await expect(card).toHaveCount(0);

    await save(request, token, "Kept kit", OK);
    try {
      await fail(request, "error");
      await page.goto("/cart");
      await expect(page.locator("main").getByRole("heading", { level: 1 })).toBeVisible();
      await expect(card).toHaveCount(0);
      // A read that never answers: the page is not held up, and no card after the 3 s limit.
      await fail(request, "timeout");
      const started = Date.now();
      await page.goto("/cart", { waitUntil: "commit" });
      await expect(page.locator("main").getByRole("heading", { level: 1 })).toBeVisible();
      expect(Date.now() - started).toBeLessThan(3_000);
      await page.waitForLoadState("load");
      await expect(card).toHaveCount(0);
    } finally {
      await fail(request, null);
    }
    await page.goto("/cart");
    await expect(card).toContainText("Kept kit");
  });

  test("/bn: Bangla labels with Latin digits, on a phone", async ({ page, request }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const phone = newPhone();
    const token = await newCustomer(request, phone);
    const pkg = await save(request, token, "Bari kit", OK);
    await request.post(`${MOCK}/store/customers/me/packages/${pkg.id}/quote`, {
      headers: as(token),
      data: { locale: "bn" },
    });
    await signIn(page, phone, "/bn/account/packages", true);
    const main = page.locator("main");
    await expect(main.getByRole("heading", { level: 1 })).toHaveText("সেভ করা প্যাকেজ");
    await expect(main.getByTestId("package-status")).toHaveText("সব মানানসই");
    await expect(main.getByTestId("package-row")).toContainText(
      /কোটেশন Q-\d{4}-\d{5} · .*-এর মধ্যে গ্রহণ করুন/,
    );
    await noOverflow(page);
    await page.goto("/bn/account/quotations");
    await expect(main.getByRole("heading", { name: "আপনার কোটেশন" })).toBeVisible();
    await expect(main.getByTestId("quotation-status")).toHaveText("কোট করা");
    await expect(main.getByRole("button", { name: /^কোটেশন Q-.* গ্রহণ ও অর্ডার$/ })).toBeVisible();
    expect(await main.innerText()).not.toMatch(/[০-৯]/);
    await noOverflow(page);
  });
});

test("builder off: quotations stay; a builder quote keeps its PDF without Accept, a staff quote keeps Accept", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  const token = await newCustomer(request, phone);
  await publishTheme(request, { flags: { package_builder: true } });
  const pkg = await save(request, token, "Builder kit", OK);
  await request.post(`${MOCK}/store/customers/me/packages/${pkg.id}/quote`, {
    headers: as(token),
    data: { locale: "en" },
  });
  await publishTheme(request, null);
  await request.post(`${MOCK}/__mock/staff-quotation`, {
    headers: as(token),
    data: { title: "Staff quote: 2 cameras", variant_id: "variant_2", quantity: 2 },
  });

  await signIn(page, phone, "/account/quotations");
  const main = page.locator("main");
  await expect(main.getByRole("heading", { name: "Your quotations" })).toBeVisible();
  const builderRow = main.getByTestId("quotation-row").filter({ hasText: "Builder kit" });
  const staffRow = main.getByTestId("quotation-row").filter({ hasText: "Staff quote" });
  await expect(builderRow.getByRole("link", { name: /^Download PDF of quotation/ })).toBeVisible();
  await expect(builderRow.getByRole("button", { name: /^Accept & Order/ })).toHaveCount(0);
  await expect(staffRow.getByRole("link", { name: /^Download PDF of quotation/ })).toBeVisible();
  await staffRow.getByRole("button", { name: /^Accept & Order quotation/ }).click();
  await page.waitForURL((u) => u.pathname === "/cart");
  await page.goto("/account/quotations");
  await expect(staffRow.getByTestId("quotation-status")).toHaveText("Accepted");
  // The builder is off: no saved-package card on the empty cart (issue 1072), though the customer
  // has one. (The staff quote's Accept above filled the cart: open a new one.)
  await page.context().clearCookies({ name: "tn_cart" });
  await page.goto("/cart");
  await expect(page.locator("main").getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByTestId("saved-package-card")).toHaveCount(0);
});
