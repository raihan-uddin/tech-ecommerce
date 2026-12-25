import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { axeViolations, newCustomer, publishTheme } from "./helpers.ts";

// Saved Packages (F-30) and quotations (F-33) in the account (issue 925) against the mock's
// builder-account routes (e2e/mock/builder-account.ts, the backend contract of issues 225 and
// 607). Off: no page, no menu entry, no quotations table. On: list priced again with the change
// since saved, Edit in the builder, Rename, Delete, Get Quote, the PDF, Accept at today's prices
// (with the price-changed confirmation), expired and cancelled quotes, and the "could not load"
// fallback for a failed or stalled read; and the builder's "Save to my account" (Review step). Runs alone (project "builder-account"): it switches the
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
    const { cart } = (await (
      await request.get(`${MOCK}/store/carts/${cartId}`, { headers: as(token) })
    ).json()) as {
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

  // The builder's "Save to my account" (Review step): opened on Review with a package's state.
  const reviewLink = () =>
    `/package-builder/cctv?p=${Buffer.from(JSON.stringify({ ...OK, picks: {}, step: 7 })).toString("base64url")}`;
  const ownPackages = async (request: APIRequestContext, token: string) =>
    (
      (await (
        await request.get(`${MOCK}/store/customers/me/packages`, { headers: as(token) })
      ).json()) as { packages: { name: string }[] }
    ).packages.map((x) => x.name);

  test("builder Save to my account: the suggested name, a double click saves once, an edited name", async ({
    page,
    request,
  }) => {
    const phone = newPhone();
    const token = await newCustomer(request, phone);
    await signIn(page, phone, "/account/packages");
    await page.goto(reviewLink());
    const form = page.getByTestId("save-package");
    await expect(form.getByLabel("Package name")).toHaveValue("Home / flat · 4 cameras");
    // Server-action POSTs that carry this form (its name field), not the builder's own pricing.
    let saves = 0;
    page.on("request", (r) => {
      if (
        r.method() === "POST" &&
        r.headers()["next-action"] &&
        (r.postData() ?? "").includes("Home / flat")
      ) {
        saves++;
      }
    });
    await form.getByRole("button", { name: "Save to my account" }).dblclick();
    const status = form.getByTestId("save-package-status");
    await expect(status).toContainText("Saved to your account as “Home / flat · 4 cameras”.");
    // Still one, a second later: the second click sent nothing.
    for (let i = 0; i < 4; i++) {
      await page.waitForTimeout(250);
      expect(await ownPackages(request, token)).toHaveLength(1);
    }
    expect(saves).toBe(1);
    await expect(status.getByRole("link", { name: "View in your account" })).toHaveAttribute(
      "href",
      "/account/packages",
    );
    expect(await ownPackages(request, token)).toEqual(["Home / flat · 4 cameras"]);

    await form.getByLabel("Package name").fill("Front door kit");
    await form.getByRole("button", { name: "Save to my account" }).click();
    await expect(status).toContainText("“Front door kit”");
    expect((await ownPackages(request, token)).sort()).toEqual(
      ["Front door kit", "Home / flat · 4 cameras"].sort(),
    );

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(form.getByRole("button", { name: "Save to my account" })).toBeVisible();
    await noOverflow(page);
  });

  test("builder Save signed out: sign-in, then back to the same package and saved", async ({
    page,
    request,
  }) => {
    const phone = newPhone();
    const token = await newCustomer(request, phone);
    const link = reviewLink();
    await page.goto(link);
    await page
      .getByTestId("save-package")
      .getByRole("button", { name: "Save to my account" })
      .click();
    await page.waitForURL((u) => u.pathname === "/account/login");
    const next = new URL(page.url()).searchParams.get("next")!;
    expect(next.startsWith("/package-builder/cctv?p=")).toBe(true);
    const state = (u: string) =>
      JSON.parse(
        Buffer.from(new URL(u, "https://x.test").searchParams.get("p")!, "base64url").toString(),
      ) as { answers: unknown; step: number };
    expect(state(next)).toMatchObject({ answers: OK.answers, step: 7 });

    await page.getByRole("textbox", { name: "Mobile number" }).fill(phone);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL((u) => u.pathname === "/package-builder/cctv");
    expect(state(page.url())).toMatchObject({ answers: OK.answers, step: 7 });
    const form = page.getByTestId("save-package");
    await form.getByRole("button", { name: "Save to my account" }).click();
    await expect(form.getByTestId("save-package-status")).toContainText("Saved to your account");
    expect(await ownPackages(request, token)).toEqual(["Home / flat · 4 cameras"]);
  });

  test("builder Save with a state that does not decode: an error, nothing saved", async ({
    page,
    request,
  }) => {
    const phone = newPhone();
    const token = await newCustomer(request, phone);
    await signIn(page, phone, "/account/packages");
    await page.goto(reviewLink());
    const form = page.getByTestId("save-package");
    // What a tampered or broken form sends: a `p` that is not a builder state.
    await form.locator('input[name="p"]').evaluate((el) => {
      (el as HTMLInputElement).value = "not-a-state";
    });
    await form.getByRole("button", { name: "Save to my account" }).click();
    await expect(form.getByTestId("save-package-status")).toHaveText(
      "We couldn't save the package. Please try again.",
    );
    expect(await ownPackages(request, token)).toEqual([]);
  });

  test("builder Save at the 50-package cap: a friendly message and the way to Saved Packages", async ({
    page,
    request,
  }) => {
    const phone = newPhone();
    const token = await newCustomer(request, phone);
    for (let i = 0; i < 50; i++) await save(request, token, `Kit ${i + 1}`, OK);
    await signIn(page, phone, "/account/packages");
    await page.goto(reviewLink());
    const form = page.getByTestId("save-package");
    await form.getByRole("button", { name: "Save to my account" }).click();
    const status = form.getByTestId("save-package-status");
    await expect(status).toContainText("You already have 50 saved packages");
    await expect(status.getByRole("link", { name: "Open Saved Packages" })).toHaveAttribute(
      "href",
      "/account/packages",
    );
    expect(await ownPackages(request, token)).toHaveLength(50);
  });

  // "Email me this quote" (issue 603; owner, 23 Dec 2026): signed-in customers only, to their own
  // account email; guests get a sign-in link back to the same package. EN and /bn.
  const EMAIL = {
    en: {
      button: "Email me this quote",
      signIn: "Sign in to email this quote to yourself",
      sent: (to: string) => `Sent to ${to}. Check your inbox.`,
      phone: "Mobile number",
      password: "Password",
      login: "Sign in",
      noEmail: "Your account has no email address yet.",
    },
    bn: {
      button: "কোটেশনটি আমাকে ইমেইল করুন",
      signIn: "কোটেশনটি নিজের ইমেইলে পেতে লগইন করুন",
      sent: (to: string) => `${to}-এ পাঠানো হয়েছে। ইনবক্স দেখুন।`,
      phone: "মোবাইল নম্বর",
      password: "পাসওয়ার্ড",
      login: "লগইন",
      noEmail: "আপনার অ্যাকাউন্টে এখনো কোনো ইমেইল নেই।",
    },
  } as const;
  /** A customer whose account has an email (the mock's newCustomer has none). */
  async function customerWithEmail(
    request: APIRequestContext,
    phone: string,
    email: string,
    confirmed = true,
  ) {
    const reg = await request.post(`${MOCK}/auth/customer/phonepass/register`, {
      data: { phone, password: PASSWORD },
    });
    const { token } = (await reg.json()) as { token: string };
    await request.post(`${MOCK}/store/customers`, {
      headers: as(token),
      data: { first_name: "Karim", last_name: "Ahmed", email },
    });
    // Quotes go only to a confirmed address (issue 1588); the test below is the unconfirmed one.
    if (confirmed) {
      const res = await request.post(`${MOCK}/__mock/confirm-email?email=${email}`);
      expect(res.ok()).toBe(true);
    }
  }
  const emailsTo = async (request: APIRequestContext, to: string) =>
    (
      (await (await request.get(`${MOCK}/__mock/quote-emails`)).json()) as {
        emails: { to: string; locale: string; total: number }[];
      }
    ).emails.filter((e) => e.to === to);
  const reviewAt = (locale: "en" | "bn") => `${locale === "bn" ? "/bn" : ""}${reviewLink()}`;

  for (const locale of ["en", "bn"] as const) {
    const s = EMAIL[locale];

    test(`${locale}: Email me this quote sends to the account email and names it masked`, async ({
      page,
      request,
    }) => {
      const phone = newPhone();
      const to = `quote${phone}@example.test`;
      await customerWithEmail(request, phone, to);
      await signIn(
        page,
        phone,
        `${locale === "bn" ? "/bn" : ""}/account/packages`,
        locale === "bn",
      );
      await page.goto(reviewAt(locale));
      const side = page.locator("aside");
      // Next to the PDF quote, in the package summary.
      await expect(side.locator("a[download]")).toBeVisible();
      const form = side.getByTestId("email-quote");
      await form.getByRole("button", { name: s.button }).click();
      await expect(form.getByTestId("email-quote-status")).toHaveText(s.sent("q…@e…"));
      // The address is shown masked, never in full.
      await expect(form.getByTestId("email-quote-status")).not.toContainText(to);
      const sent = await emailsTo(request, to);
      expect(sent).toHaveLength(1);
      expect(sent[0]!.locale).toBe(locale);
      const screen = await page.request.post(`${MOCK}/store/builder/cctv/evaluate`, {
        data: OK,
      });
      expect(sent[0]!.total).toBe(
        ((await screen.json()) as { totals: { total: number } }).totals.total,
      );
      expect(await axeViolations(page)).toEqual([]);
    });

    test(`${locale}: signed out, a sign-in link that comes back to the same package`, async ({
      page,
      request,
    }) => {
      const phone = newPhone();
      const to = `back${phone}@example.test`;
      await customerWithEmail(request, phone, to);
      await page.goto(reviewAt(locale));
      const side = page.locator("aside");
      await expect(side.getByRole("button", { name: s.button })).toHaveCount(0);
      await side.getByRole("link", { name: s.signIn }).click();
      await page.waitForURL((u) => u.pathname === `${locale === "bn" ? "/bn" : ""}/account/login`);
      const next = new URL(page.url()).searchParams.get("next")!;
      expect(next.startsWith(`${locale === "bn" ? "/bn" : ""}/package-builder/cctv?p=`)).toBe(true);
      const state = (u: string) =>
        JSON.parse(
          Buffer.from(new URL(u, "https://x.test").searchParams.get("p")!, "base64url").toString(),
        ) as { answers: unknown; step: number };
      expect(state(next)).toMatchObject({ answers: OK.answers, step: 7 });

      await page.getByRole("textbox", { name: s.phone }).fill(phone);
      await page.getByLabel(s.password).fill(PASSWORD);
      await page.getByRole("button", { name: s.login, exact: true }).click();
      await page.waitForURL(
        (u) => u.pathname === `${locale === "bn" ? "/bn" : ""}/package-builder/cctv`,
      );
      expect(state(page.url())).toMatchObject({ answers: OK.answers, step: 7 });
      const form = page.locator("aside").getByTestId("email-quote");
      await form.getByRole("button", { name: s.button }).click();
      await expect(form.getByTestId("email-quote-status")).toHaveText(s.sent("b…@e…"));
      expect(await emailsTo(request, to)).toHaveLength(1);
    });
  }

  test("Email me this quote without an email on the account: the way to add one", async ({
    page,
    request,
  }) => {
    const phone = newPhone();
    await newCustomer(request, phone);
    await signIn(page, phone, "/account/packages");
    await page.goto(reviewAt("en"));
    const form = page.locator("aside").getByTestId("email-quote");
    await form.getByRole("button", { name: EMAIL.en.button }).click();
    const status = form.getByTestId("email-quote-status");
    await expect(status).toContainText(EMAIL.en.noEmail);
    await expect(status.getByRole("link", { name: "Open account details" })).toHaveAttribute(
      "href",
      "/account/profile",
    );
  });

  for (const locale of ["en", "bn"] as const) {
    const s = EMAIL[locale];
    test(`${locale}: Email me this quote before the email is confirmed: what to do, and the link`, async ({
      page,
      request,
    }) => {
      const bn = locale === "bn";
      const phone = newPhone();
      const to = `later${phone}@example.test`;
      await customerWithEmail(request, phone, to, false);
      await signIn(page, phone, `${bn ? "/bn" : ""}/account/packages`, bn);
      await page.goto(reviewAt(locale));
      const side = page.locator("aside");
      const form = side.getByTestId("email-quote");
      const status = form.getByTestId("email-quote-status");
      await form.getByRole("button", { name: s.button }).click();
      await expect(status).toContainText(
        bn ? "আগে আপনার ইমেইল ঠিকানা নিশ্চিত করুন" : "Confirm your email address first",
      );
      expect(await emailsTo(request, to)).toHaveLength(0);

      const link = side.getByTestId("send-confirm-link");
      await link
        .getByRole("button", { name: bn ? "আমাকে লিংক পাঠান" : "Send me the link" })
        .click();
      await expect(link.getByRole("status")).toContainText(
        bn ? "একটি লিংক পাঠানো হয়েছে" : "We've sent a link to the email on your account",
      );
      expect(await axeViolations(page)).toEqual([]);
      const { token, locale: sentIn } = (await (
        await request.get(`${MOCK}/__mock/email-confirm-token?email=${to}`)
      ).json()) as { token: string; locale: string };
      expect(sentIn).toBe(locale);
      await request.post(`${MOCK}/store/customers/email-confirm`, { data: { token } });

      // Confirmed (in another tab): the same button now sends the quote.
      await form.getByRole("button", { name: s.button }).click();
      await expect(status).toHaveText(s.sent("l…@e…"));
      await expect(link).toHaveCount(0);
      expect(await emailsTo(request, to)).toHaveLength(1);

      // Phones: the same package, the same answer.
      await page.setViewportSize({ width: 390, height: 844 });
      await noOverflow(page);
    });
  }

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

    // The builder's save form suggests the Bangla place and camera count (Latin digits).
    await page.goto(`/bn${reviewLink()}`);
    await expect(page.getByTestId("save-package").getByLabel("প্যাকেজের নাম")).toHaveValue(
      "বাসা / ফ্ল্যাট · 4টি ক্যামেরা",
    );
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

test("accepting a quotation there is too little stock for says so, in বাংলা too (issue 1796)", async ({
  page,
  request,
}) => {
  const phone = newPhone();
  const token = await newCustomer(request, phone);
  await request.post(`${MOCK}/__mock/staff-quotation`, {
    headers: as(token),
    data: { title: "Staff quote: too many", variant_id: "variant_2", quantity: 9999 },
  });
  await signIn(page, phone, "/account/quotations");
  const status = page.locator("main").getByRole("status");
  for (const [path, text] of [
    ["/account/quotations", /^There is not enough stock for this quotation now/],
    ["/bn/account/quotations", /^এই কোটেশনের সব পণ্য এখন যথেষ্ট স্টকে নেই/],
  ] as const) {
    await page.goto(path);
    const row = page.getByTestId("quotation-row");
    await row.locator("form").getByRole("button").click();
    await expect(status).toHaveText(text);
    await expect(row.locator("form")).toHaveCount(1); // still open
  }
});
