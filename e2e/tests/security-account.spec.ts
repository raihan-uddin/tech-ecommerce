import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { axeViolations, newCustomer, publishTheme } from "./helpers.ts";

// Security packages in the account and as shared links (issue 609): a package that cannot be priced
// now, one with doors (its question comes first, in the builder), a lock on request that is in no
// total, and Accept with somebody to call. The mock answers these packages as the test sends them.
// Runs alone (project "security-account"): it switches both builders on for the whole shop.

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

const TERMINAL = {
  role: "terminal",
  variant_id: "variant_t",
  product_id: "prod_t",
  title: "Face terminal",
  quantity: 2,
  unit_price: 9000,
  total: 18000,
};
const LOCK = { variant_id: "variant_l", title: "Magnetic lock", quantity: 2 };
const DOORS = {
  answers: { purpose: "access", place: "office", doors: [{ type: "wooden", count: 2 }] },
  picks: { terminal: { variant_id: "variant_t" } },
};
const ATTENDANCE = { answers: { purpose: "attendance", place: "shop" }, picks: DOORS.picks };
const now = { total: 18000, status: "ok", delta: 0, lines: [TERMINAL], checks: [] };

const saved = (id: string, name: string, over: object) => ({
  id,
  name,
  builder: "security",
  created_at: "2026-12-20T06:00:00.000Z",
  updated_at: "2026-12-20T06:00:00.000Z",
  saved: { total: 18000, status: "ok", lines: [TERMINAL] },
  state: "draft",
  quotation: null,
  ...over,
});

async function signIn(page: Page, phone: string, next: string, bn = false) {
  await page.goto(`${bn ? "/bn" : ""}/account/login?next=${encodeURIComponent(next)}`);
  await page.getByRole("textbox", { name: bn ? "মোবাইল নম্বর" : "Mobile number" }).fill(phone);
  await page.getByLabel(bn ? "পাসওয়ার্ড" : "Password").fill(PASSWORD);
  await page.getByRole("button", { name: bn ? "লগইন" : "Sign in", exact: true }).click();
  await page.waitForURL((u) => u.pathname === next, { waitUntil: "domcontentloaded" });
}

const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );

const put = async (request: APIRequestContext, token: string, view: object) =>
  expect(
    (
      await request.post(`${MOCK}/__mock/security-package`, { headers: as(token), data: { view } })
    ).status(),
  ).toBe(201);

test.beforeAll(async ({ request }) => {
  await publishTheme(request, { flags: { package_builder: true, security_builder: true } });
});
test.afterAll(async ({ request }) => {
  await publishTheme(request, null);
});

test("saved packages: doors go to the builder, no price is said, a lock on request is named", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  const token = await newCustomer(request, phone);
  await put(
    request,
    token,
    saved("savpkg_s1", "Two office doors", {
      request: DOORS,
      ask_escape_door: true,
      current: { ...now, requested: [LOCK] },
    }),
  );
  await put(request, token, saved("savpkg_s2", "Old kit", { request: ATTENDANCE, current: null }));
  await put(
    request,
    token,
    saved("savpkg_s3", "Shop staff", { request: ATTENDANCE, current: now }),
  );

  await signIn(page, phone, "/account/packages");
  const rows = page.locator("main").getByTestId("package-row");
  await expect(rows).toHaveCount(3);

  const doors = rows.filter({ hasText: "Two office doors" });
  await expect(doors.getByTestId("package-requested")).toHaveText(
    "Not enough in stock, so not in the total: 2 × Magnetic lock",
  );
  await expect(doors).toContainText("৳18,000");
  await expect(doors.getByTestId("package-note")).toContainText("one question about the doors");
  await expect(doors.getByRole("button", { name: /^(Get Quote|Share|Add to Cart)/ })).toHaveCount(
    0,
  );
  const edit = await doors
    .getByRole("link", { name: /^Edit Two office doors/ })
    .getAttribute("href");
  expect(edit).toMatch(/^\/package-builder\/security\?p=/);
  // The link never carries an answer to the question.
  expect(
    Buffer.from(new URL(edit!, "https://x.test").searchParams.get("p")!, "base64url").toString(),
  ).not.toContain("escape_door");

  const old = rows.filter({ hasText: "Old kit" });
  await expect(old.getByTestId("package-note")).toContainText("can't show today's price");
  await expect(old).toContainText("2 × Face terminal");
  await expect(old).not.toContainText("৳");
  await expect(old.getByRole("button", { name: /^Get Quote/ })).toHaveCount(0);

  const staff = rows.filter({ hasText: "Shop staff" });
  await expect(staff.getByRole("button", { name: "Get Quote for Shop staff" })).toBeVisible();

  expect(await axeViolations(page)).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
});

test("a quotation with a lock on request: who to call, a price change, then the cart", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  const token = await newCustomer(request, phone);
  const pkg = (await (
    await request.post(`${MOCK}/store/customers/me/packages`, {
      headers: as(token),
      data: {
        name: "Office door",
        request: { answers: { place: "home", cameras: { indoor: 2, outdoor: 2 } } },
      },
    })
  ).json()) as { package: { id: string } };
  const { quotation } = (await (
    await request.post(`${MOCK}/store/customers/me/packages/${pkg.package.id}/quote`, {
      headers: as(token),
      data: { locale: "en" },
    })
  ).json()) as { quotation: { id: string; total: number } };
  const change = (data: object) =>
    request.post(`${MOCK}/__mock/quotations/${quotation.id}`, { data });
  await change({ builder: "security", requested: [LOCK] });

  await signIn(page, phone, "/account/quotations");
  const main = page.locator("main");
  await expect(main.getByTestId("quotation-requested")).toHaveText(
    "Not enough in stock, so not in the total: 2 × Magnetic lock",
  );
  const form = main.getByTestId("accept-contact");
  await expect(form).toContainText("we use them to call you about this lock");
  const accept = form.getByRole("button", { name: /^Accept & Order quotation Q-/ });

  // Nothing typed: each field says so and nothing is sent.
  await accept.click();
  await expect(form.getByText("This field is required")).toHaveCount(2);

  await change({ today_total: quotation.total + 500 });
  await form.getByLabel("Your name").fill("Test Customer");
  await form.getByLabel(/mobile/i).fill("01700000000");

  // No answer: the page stays, says so and keeps what was typed (issue 1847).
  await page.route("**/*", (route) =>
    route.request().headers()["next-action"] ? route.abort() : route.fallback(),
  );
  await accept.click();
  await expect(page.getByTestId("toast")).toBeVisible();
  await expect(form.getByLabel("Your name")).toHaveValue("Test Customer");
  await page.unroute("**/*");
  await accept.click();
  await expect(form.getByTestId("price-confirm")).toBeVisible();
  // What was typed stays in the form and is never in the address.
  await expect(form.getByLabel("Your name")).toHaveValue("Test Customer");
  expect(page.url()).not.toContain("01700000000");
  expect(await axeViolations(page)).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);

  await form.getByRole("button", { name: /^Accept at ৳/ }).click();
  await page.waitForURL((u) => u.pathname === "/cart");
  const { contact } = (await (await change({ read_contact: true })).json()) as { contact: unknown };
  expect(contact).toEqual({ name: "Test Customer", phone: "01700000000", locale: "en" });
});

test("shared links: a lock on request without an amount; a package that cannot be priced", async ({
  page,
  request,
}) => {
  const share = async (over: object) => {
    const res = await request.post(`${MOCK}/__mock/security-share`, {
      data: {
        builder: "security",
        shared_at: "2026-12-20T06:00:00.000Z",
        request: DOORS,
        ask_escape_door: true,
        label: {
          en: "Door access package · Office · 2 doors",
          bn: "অ্যাক্সেস কন্ট্রোল প্যাকেজ · অফিস · 2টি দরজা",
        },
        shared: { total: 18000, lines: [TERMINAL] },
        price_changes: [],
        stock_flags: [],
        ...over,
      },
    });
    return ((await res.json()) as { code: string }).code;
  };
  const code = await share({
    current: { ...now, requested: [LOCK], installation: { mode: "phone", amount: null } },
  });
  const main = page.locator("main");
  await page.goto(`/b/${code}`);
  await expect(main.getByRole("heading", { level: 1 })).toHaveText(
    "Door access package · Office · 2 doors",
  );
  const lock = main.getByTestId("share-requested");
  await expect(lock).toContainText("Magnetic lock");
  await expect(lock).toContainText("—");
  await expect(lock).not.toContainText("৳");
  await expect(main.getByTestId("share-all-good")).toHaveCount(0);
  await expect(main.getByRole("button", { name: "Add all to cart" })).toHaveCount(0);
  await expect(main.getByRole("link", { name: "Open & change in builder" })).toHaveAttribute(
    "href",
    /^\/package-builder\/security\?p=/,
  );
  expect(await axeViolations(page)).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await expect(lock).toContainText("If you order, we call you about it.");
  await page.goto(`/bn/b/${code}`);
  await expect(lock).toContainText("অর্ডার করলে এটি নিয়ে আমরা আপনাকে কল করব।");
  await noOverflow(page);

  await page.goto(`/bn/b/${await share({ label: null, current: null })}`);
  await expect(main.getByTestId("share-needs-change")).toContainText(
    "আজকের দাম এখন দেখানো যাচ্ছে না",
  );
  await expect(main.getByTestId("share-line")).toHaveCount(1);
  await expect(main).not.toContainText("৳");
});
