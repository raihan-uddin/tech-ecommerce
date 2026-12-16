import { createHmac } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { axeViolations } from "./helpers.ts";

// CCTV Package Builder, customer flow (issues 575, 578, 582) against the mock's builder routes
// (e2e/mock/builder.ts). The builder is off for both clients: every page is a 404 and nothing
// links to it. Switched on in the published theme, the hub, Quick quote and the builder work,
// with prices only from the API. Runs alone (project "package-builder"): the switch changes the
// header and sitemap of the whole shop.

const SECRET = process.env.REVALIDATE_SECRET;
test.skip(
  !process.env.E2E_BASE_URL || !process.env.E2E_MOCK || !SECRET || !process.env.CLIENT,
  "needs E2E_BASE_URL, E2E_MOCK=1, REVALIDATE_SECRET and CLIENT",
);
test.describe.configure({ mode: "serial" });

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const PAGES = ["/package-builder", "/package-builder/quick-quote", "/package-builder/cctv"];

async function revalidate(request: APIRequestContext, tags: string[]) {
  const body = JSON.stringify({ tags });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const res = await request.post("/api/revalidate", {
    headers: {
      "content-type": "application/json",
      "x-revalidate-timestamp": timestamp,
      "x-revalidate-signature":
        "sha256=" + createHmac("sha256", SECRET!).update(`${timestamp}.${body}`).digest("hex"),
    },
    data: body,
  });
  expect(res.status()).toBe(200);
}

async function publish(request: APIRequestContext, theme: object | null) {
  await request.post(`${MOCK}/__mock/theme`, theme ? { data: theme } : {});
  await revalidate(request, ["settings"]);
}

/** The ?p= value of a builder state (same encoding as the storefront). */
const p = (state: object) => Buffer.from(JSON.stringify(state)).toString("base64url");

/** Nothing a customer may see: staff-only margin text or a fixed validity period. */
async function noForbiddenText(page: Page) {
  const text = await page.locator("main").innerText();
  expect(text).not.toMatch(/STAFF ONLY|margin/i);
  // The quote is never promised for a period (owner, 15 Dec): no "valid 7 days" or similar.
  expect(text).not.toMatch(/\bvalid\b|validity|7-day quote|মেয়াদ/i);
}

const survey = (request: APIRequestContext, body?: object) =>
  request.post(`${MOCK}/__mock/builder-survey`, body ? { data: body } : {});

test.afterAll(async ({ request }) => {
  await survey(request);
  await publish(request, null);
});

test("off: every builder page is a 404 and nothing links to it", async ({ request, page }) => {
  await publish(request, null);
  for (const path of [...PAGES, ...PAGES.map((x) => `/bn${x}`)]) {
    expect([path, (await request.get(path)).status()]).toEqual([path, 404]);
  }
  expect((await request.post(`${MOCK}/store/builder/cctv/evaluate`, { data: {} })).status()).toBe(
    404,
  );
  await page.goto("/");
  await expect(page.locator('a[href*="/package-builder"]')).toHaveCount(0);
});

test.describe("on", () => {
  test.beforeAll(async ({ request }) => {
    await publish(request, { flags: { package_builder: true } });
    // Ready-made prices are cached for a minute: start from the mock's current answers.
    await revalidate(request, ["builder"]);
  });

  test("hub: H1, breadcrumbs, live package prices and the quote note", async ({ page }) => {
    await page.goto("/package-builder");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const ld = await page.locator('script[type="application/ld+json"]').allTextContents();
    expect(ld.some((s) => s.includes('"BreadcrumbList"'))).toBe(true);
    await expect(page).not.toHaveTitle(/^$/);
    await expect(page.locator('meta[name="robots"][content*="noindex"]')).toHaveCount(0);
    // Canonical and hreflang on the shop's own origin (site URL), EN and বাংলা.
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      /^https?:\/\/[^/]+\/package-builder$/,
    );
    await expect(page.locator('link[rel="alternate"][hreflang="bn"]')).toHaveAttribute(
      "href",
      /^https?:\/\/[^/]+\/bn\/package-builder$/,
    );
    await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveAttribute(
      "href",
      /^https?:\/\/[^/]+\/package-builder$/,
    );
    for (const place of ["home", "shop", "office"]) {
      await expect(page.getByTestId(`package-${place}`).getByTestId("package-price")).toContainText(
        "৳",
      );
    }
    await expect(page.getByTestId("package-factory")).toBeVisible();
    // Ready-made packages (issue 563): the engine's recording estimate as the highlight.
    await expect(page.getByTestId("package-home").getByTestId("package-highlight")).toContainText(
      "days of 24/7 recording (estimate)",
    );
    await expect(page.getByTestId("quote-note")).toContainText(
      "confirmed when you place the order",
    );
    await noForbiddenText(page);
    // The header links to it while it is on.
    await expect(page.locator('header a[href$="/package-builder"]').first()).toBeAttached();
  });

  test("quick quote: priced with no tap, re-priced on a tap, added to the cart", async ({
    page,
  }) => {
    await page.goto("/package-builder/quick-quote");
    const summary = page.getByTestId("package-summary");
    await expect(page.getByTestId("camera-count")).toContainText("4 cameras");
    const total = summary.getByTestId("package-total");
    await expect(total).toContainText("৳");
    const before = await total.innerText();
    await expect(summary.getByTestId("quote-note")).toBeVisible();
    // Never the margin check.
    await expect(summary.locator('[data-check="margin"]')).toHaveCount(0);

    // Tap 1: one more place (stairs, indoors): a new price from the API.
    await page.getByRole("button", { name: /Stairs/ }).click();
    await expect(page.getByTestId("camera-count")).toContainText("5 cameras");
    await expect(total).not.toHaveText(before);
    // Tap 2: a budget compares the API's total only.
    await page.getByRole("button", { name: /20,000/ }).click();
    await expect(page.getByTestId("budget-status")).toBeVisible();
    // Tap 3: add it.
    await summary.getByRole("button", { name: "Add package to cart" }).click();
    const drawer = page.getByRole("dialog");
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText("NVR4131");
    await noForbiddenText(page);
  });

  test("cart: the package is one group, edited in the builder, removed whole (P-09)", async ({
    page,
  }) => {
    await page.goto("/package-builder/quick-quote");
    const summary = page.getByTestId("package-summary");
    await expect(summary.getByTestId("package-total")).toContainText("৳");
    await summary.getByRole("button", { name: "Add package to cart" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.goto("/cart");
    const group = page.getByTestId("cart-package");
    await expect(group.getByRole("heading", { level: 2 })).toHaveText(
      "CCTV package · Home / flat · 4 cameras",
    );
    await expect(group).toContainText("Built with Package Builder");
    // The installation is never a cart line or in the total (#1328).
    await expect(group).not.toContainText("Installation");
    await expect(group).toContainText("Stock checked just now");
    // The parts have no quantity or remove controls of their own.
    await expect(group.getByRole("spinbutton")).toHaveCount(0);
    const edit = group.getByRole("link", { name: "Edit in builder" });
    await expect(edit).toHaveAttribute("href", /\/package-builder\/cctv\?p=/);
    await group.getByRole("button", { name: /Remove the whole package/ }).click();
    await expect(page.getByRole("heading", { name: "Your cart is empty", level: 1 })).toBeVisible();
  });

  test("cart: Edit in builder then Add replaces the package, never a second one (#594)", async ({
    page,
  }) => {
    await page.goto("/package-builder/quick-quote");
    const summary = page.getByTestId("package-summary");
    await expect(summary.getByTestId("package-total")).toContainText("৳");
    await summary.getByRole("button", { name: "Add package to cart" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.goto("/cart");
    await expect(page.getByTestId("cart-package")).toHaveCount(1);
    await page.getByTestId("cart-package").getByRole("link", { name: "Edit in builder" }).click();
    await expect(page).toHaveURL(/\/package-builder\/cctv\?p=/);
    const side = page.locator("aside").getByTestId("package-summary");
    await expect(side).toHaveAttribute("data-status", "ok");
    // Add the edited package (opened from the cart): it replaces the one in the cart.
    await side.getByRole("button", { name: "Add package to cart" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.goto("/cart");
    await expect(page.getByTestId("cart-package")).toHaveCount(1);
    await page
      .getByTestId("cart-package")
      .getByRole("button", { name: /Remove the whole package/ })
      .click();
    await expect(page.getByRole("heading", { name: "Your cart is empty", level: 1 })).toBeVisible();
  });

  test("cart: a package part that sells out blocks checkout, and the fix is the builder (#594)", async ({
    page,
  }) => {
    await page.goto("/package-builder/quick-quote");
    const summary = page.getByTestId("package-summary");
    await expect(summary.getByTestId("package-total")).toContainText("৳");
    await summary.getByRole("button", { name: "Add package to cart" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    const cartId = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
    const cart = (await (await page.request.get(`${MOCK}/store/carts/${cartId}`)).json()) as {
      cart: { items: { product_id: string; metadata?: { package?: { role: string } } }[] };
    };
    const recorder = cart.cart.items.find((i) => i.metadata?.package?.role === "recorder")!;
    const stock = (query = "") =>
      page.request.post(`${MOCK}/__mock/stock?product=${recorder.product_id}${query}`);
    try {
      await stock("&state=out");
      await page.goto("/cart");
      const group = page.getByTestId("cart-package");
      await expect(group.getByTestId("line-stock")).toHaveText("Out of stock now.");
      await expect(group.getByRole("alert")).toContainText("Edit the package in the builder");
      await expect(group.getByRole("link", { name: "Edit in builder" })).toHaveAttribute(
        "href",
        /\/package-builder\/cctv\?p=/,
      );
      await expect(page.locator("a[aria-disabled=true]", { hasText: "Checkout" })).not.toHaveCount(
        0,
      );
      // Its parts still cannot be removed one by one.
      await expect(
        group.getByRole("button", { name: /^Remove (?!the whole package)/ }),
      ).toHaveCount(0);
    } finally {
      await stock();
      await page.goto("/cart");
      await page
        .getByTestId("cart-package")
        .getByRole("button", { name: /Remove the whole package/ })
        .click();
      await expect(
        page.getByRole("heading", { name: "Your cart is empty", level: 1 }),
      ).toBeVisible();
    }
  });

  test("builder: a blocking check, its one-tap fix, swaps and the estimate", async ({ page }) => {
    const small = {
      answers: { place: "office", cameras: { indoor: 6, outdoor: 4 } },
      picks: { recorder: { variant_id: "variant_31", quantity: 1 } },
      step: 4,
    };
    await page.goto(`/package-builder/cctv?p=${p(small)}`);
    const side = page.locator("aside").getByTestId("package-summary");
    await expect(side).toHaveAttribute("data-status", "blocked");
    await expect(side.locator('[data-check="recorder_channels"]')).toHaveAttribute(
      "data-level",
      "block",
    );
    await expect(side.getByRole("button", { name: "Add package to cart" })).toBeDisabled();
    await side.getByRole("button", { name: /Switch to the 16-port recorder/ }).click();
    await expect(side).toHaveAttribute("data-status", "ok");
    await expect(side.getByRole("button", { name: "Add package to cart" })).toBeEnabled();
    await expect(side.getByTestId("package-storage")).toContainText("estimate");
    // The URL keeps the answers: a reload shows the same package.
    await expect(page).toHaveURL(/[?&]p=/);
    await page.reload();
    await expect(side).toHaveAttribute("data-status", "ok");

    // No pick: the engine chose the bigger recorder and says why.
    await page.goto(`/package-builder/cctv?p=${p({ ...small, picks: {} })}`);
    await expect(side.getByTestId("package-swaps")).toContainText("→");
    await noForbiddenText(page);
  });

  test("builder: stepper and counts re-price; incomplete offers its actions", async ({ page }) => {
    await page.goto(
      `/package-builder/cctv?p=${p({ answers: { place: "home", cameras: { indoor: 2, outdoor: 2 } }, picks: {}, step: 2 })}`,
    );
    await expect(page.getByRole("button", { name: "Cameras", exact: true })).toHaveAttribute(
      "aria-current",
      "step",
    );
    const total = page.locator("aside").getByTestId("package-total");
    const before = await total.innerText();
    await page.getByRole("button", { name: "One more camera (Indoor)" }).click();
    await expect(page.getByTestId("count-indoor")).toHaveText("3");
    await expect(total).not.toHaveText(before);

    await page.goto(
      `/package-builder/cctv?p=${p({ answers: { place: "other", cameras: { indoor: 2, outdoor: 0 } }, picks: {}, step: 1 })}`,
    );
    const side = page.locator("aside").getByTestId("package-summary");
    await expect(side).toHaveAttribute("data-status", "incomplete");
    await expect(side.getByRole("link", { name: "Request a product" })).toBeVisible();
    await expect(side).not.toContainText(/within \d|hours|24 ?h/i);
  });

  test("steps 4-6: choices from the API, disabled with a reason, priced again", async ({
    page,
  }) => {
    const state = {
      answers: { place: "office", cameras: { indoor: 6, outdoor: 4 } },
      picks: {},
      step: 4,
    };
    await page.goto(`/package-builder/cctv?p=${p(state)}`);
    const side = page.locator("aside").getByTestId("package-summary");
    const recorders = page.getByTestId("options-recorder");
    // Too small and out of stock: listed, disabled, with the API's reason.
    await expect(recorders.locator('[data-option="variant_31"]')).toContainText(
      "8 channels: you have 10 cameras",
    );
    await expect(recorders.getByRole("radio", { name: /NVR4131/ })).toBeDisabled();
    await expect(recorders.locator('[data-option="variant_32"]')).toContainText("Out of stock");
    // Price on request: the reason, never "৳0" or a price difference.
    const onRequest = recorders.locator('[data-option="variant_35"]');
    await expect(onRequest).toContainText("Price on request");
    await expect(onRequest).not.toContainText("৳");
    await expect(recorders).toHaveAttribute("aria-busy", "false");
    await expect(recorders.getByRole("radio", { name: /NVR4130/ })).toBeChecked();
    await expect(recorders.locator('[data-option="variant_30"]')).toContainText("In your package");

    // Storage: recording mode and a bigger disk, with its estimate.
    await page.getByRole("button", { name: /Next: Storage/ }).click();
    const disks = page.getByTestId("options-disk");
    await expect(disks.locator('[data-option="variant_11"]')).toContainText(/^.*\+৳/);
    const before = await side.getByTestId("package-total").innerText();
    await disks.getByRole("radio", { name: /2 TB/ }).check();
    await expect(side.getByTestId("package-total")).not.toHaveText(before);
    await expect(disks.getByRole("radio", { name: /2 TB/ })).toBeChecked();
    await page.getByRole("button", { name: "On motion only" }).click();
    await expect(page.getByRole("button", { name: "On motion only" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(disks.locator('[data-option="variant_11"]')).toContainText("(estimate)");

    // Accessories: no PoE switch, delivery only.
    await page.getByRole("button", { name: /Next: Accessories/ }).click();
    const poe = page.getByTestId("options-poe_switch");
    await poe.getByRole("radio", { name: /None/ }).check();
    await expect(poe.getByRole("radio", { name: /None/ })).toBeChecked();
    await page.getByRole("button", { name: "Delivery only, I'll install" }).click();
    await expect(side).toContainText("Delivery only: you install");

    // Review (issue 595): grouped, checks summary, totals match; Change keeps the answers.
    await page.getByRole("button", { name: /Next: Review/ }).click();
    const review = page.getByTestId("review");
    await expect(review.getByTestId("review-checks")).toContainText("All checks passed");
    for (const g of ["cameras", "recording", "service"]) {
      await expect(review.locator(`[data-group="${g}"]`)).toBeVisible();
    }
    await expect(review.locator('[data-group="cabling"]')).toHaveCount(0);
    await expect(review.getByTestId("review-total")).toHaveText(
      await side.getByTestId("package-total").innerText(),
    );
    await expect(review).toContainText("Calculated at checkout");
    await review.getByRole("button", { name: "Change Recording" }).click();
    await expect(page.getByRole("button", { name: "Recorder", exact: true })).toHaveAttribute(
      "aria-current",
      "step",
    );
    await page.getByRole("button", { name: /Next: Storage/ }).click();
    await expect(
      page.getByTestId("options-disk").getByRole("radio", { name: /2 TB/ }),
    ).toBeChecked();
    await expect(page.getByRole("button", { name: "On motion only" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await noForbiddenText(page);
  });

  test("a package is all or nothing: one refused part, nothing added", async ({ page }) => {
    await page.goto(
      `/package-builder/cctv?p=${p({ answers: { place: "warehouse", cameras: { indoor: 2, outdoor: 1 } }, picks: {}, step: 1 })}`,
    );
    const side = page.locator("aside").getByTestId("package-summary");
    await expect(side).toHaveAttribute("data-status", "ok");
    await side.getByRole("button", { name: "Add package to cart" }).click();
    await expect(side.getByText("Could not add the full package")).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.goto("/cart");
    await expect(page.getByRole("heading", { name: "Your cart is empty", level: 1 })).toBeVisible();
  });

  test("Quick quote wishes: own recorder leaves it out; a wish no camera meets is said", async ({
    page,
  }) => {
    await page.goto("/package-builder/quick-quote");
    const summary = page.getByTestId("package-summary");
    await expect(summary.getByTestId("package-lines")).toContainText("Network Video Recorder");
    await page.getByRole("button", { name: "I already have a recorder" }).click();
    await page.getByRole("button", { name: "8 channels" }).click();
    await expect(summary.getByTestId("package-lines")).not.toContainText("Network Video Recorder");
    await page.getByRole("button", { name: "Colour picture at night" }).click();
    await expect(summary.locator('[data-check="preference"]')).toContainText("colour at night");
    // The full builder opens with the same wishes.
    await summary.getByRole("link", { name: "Customise in full builder" }).click();
    await page.getByRole("button", { name: "Recorder", exact: true }).click();
    await expect(page.getByRole("checkbox", { name: "I already have a recorder" })).toBeChecked();
    await expect(page.getByRole("button", { name: "8 channels" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  test("What matters most: chips keep the order they were tapped in", async ({ page }) => {
    await page.goto(
      `/package-builder/cctv?p=${p({ answers: { place: "home", cameras: { indoor: 2, outdoor: 2 } }, picks: {}, step: 3 })}`,
    );
    const field = page.getByTestId("priorities");
    await field.getByRole("button", { name: /Best picture/ }).click();
    await field.getByRole("button", { name: /Lowest price/ }).click();
    await expect(field.getByRole("button", { name: /Best picture/ })).toContainText("1");
    await expect(field.getByRole("button", { name: /Lowest price/ })).toContainText("2");
    await field.getByRole("button", { name: /Best picture/ }).click();
    await expect(field.getByRole("button", { name: /Lowest price/ })).toContainText("1");
    await page.reload();
    await expect(field.getByRole("button", { name: /Lowest price/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  test("site survey follows the shop's setting: free, paid with its fee, or off", async ({
    page,
    request,
  }) => {
    const review = `/package-builder/cctv?p=${p({ answers: { place: "home", cameras: { indoor: 2, outdoor: 2 } }, picks: {}, step: 7 })}`;
    try {
      await survey(request, { mode: "free" });
      await page.goto(review);
      await expect(page.getByTestId("survey-button")).toHaveText("Ask for a free site survey");
      await page.goto("/bn" + review);
      await expect(page.getByTestId("survey-button")).toHaveText("বিনামূল্যে সাইট সার্ভের অনুরোধ করুন");

      await survey(request, { mode: "paid", fee: 1500 });
      await page.goto(review);
      await expect(page.getByTestId("survey-button")).toHaveText(
        /^Ask for a site survey \(৳\s?1,500\)$/,
      );
      await revalidate(request, ["builder"]);
      await page.goto("/package-builder");
      await expect(page.getByTestId("package-factory")).toContainText(/৳\s?1,500/);
      await expect(page.locator("main")).toContainText(
        "big projects are quoted after a site survey",
      );

      await survey(request, { mode: "off" });
      await page.goto(review);
      await expect(page.getByTestId("survey-button")).toHaveCount(0);
      await page.goto(
        `/package-builder/cctv?p=${p({ answers: { place: "other", cameras: { indoor: 2, outdoor: 0 } }, picks: {}, step: 1 })}`,
      );
      await expect(page.locator("aside")).not.toContainText("site survey");
      // Off: no factory / project survey card on the hub either.
      await revalidate(request, ["builder"]);
      await page.goto("/package-builder");
      await expect(page.getByTestId("package-home")).toBeVisible();
      await expect(page.getByTestId("package-factory")).toHaveCount(0);
      await expect(page.locator("main")).toContainText("big projects are priced separately");
      await expect(page.locator("main")).not.toContainText("site survey");
    } finally {
      await survey(request);
      await revalidate(request, ["builder"]);
    }
  });

  const taka = (text: string) => Number(text.replace(/[^0-9]/g, ""));
  const engineTotal = async (request: APIRequestContext, body: object) =>
    (
      (await (
        await request.post(`${MOCK}/store/builder/cctv/evaluate`, { data: body })
      ).json()) as {
        totals: { total: number };
      }
    ).totals.total;

  test("hub: each ready-made price equals the engine's total; one builder card (CCTV)", async ({
    page,
    request,
  }) => {
    await page.goto("/package-builder");
    const ready = {
      home: { place: "home", cameras: { indoor: 2, outdoor: 2 } },
      shop: { place: "shop", cameras: { indoor: 3, outdoor: 1 } },
      office: { place: "office", cameras: { indoor: 6, outdoor: 2 } },
    };
    for (const [id, answers] of Object.entries(ready)) {
      const shown = taka(
        await page.getByTestId(`package-${id}`).getByTestId("package-price").innerText(),
      );
      expect([id, shown]).toEqual([id, await engineTotal(request, { answers, picks: {} })]);
    }
    // Only the CCTV builder exists: no card for Security, Network or PC builders.
    await expect(
      page.locator('main a[href*="/package-builder/"]').filter({ hasText: /Security|Network|PC/i }),
    ).toHaveCount(0);
  });

  // ---- Issue 563: ready-made packages are priced live from today's prices and stock ----------

  test("ready-made (#563): a price change reaches the hub once the shop revalidates, EN and বাংলা", async ({
    page,
    request,
  }) => {
    const price = async () =>
      taka(await page.getByTestId("package-home").getByTestId("package-price").innerText());
    try {
      await page.goto("/package-builder");
      const before = await price();
      expect(before).toBe(
        await engineTotal(request, {
          answers: { place: "home", cameras: { indoor: 2, outdoor: 2 } },
          picks: {},
        }),
      );
      // The indoor camera of the home package gets dearer by 500 (two of them: +1,000).
      await request.post(`${MOCK}/__mock/builder-price`, { data: { index: 2, price: 3200 + 500 } });
      // The backend revalidates `listing` for every price or stock change (storefront-revalidate).
      await revalidate(request, ["listing"]);
      for (const prefix of ["", "/bn"]) {
        await page.goto(`${prefix}/package-builder`);
        expect(await price()).toBe(before + 1000);
      }
      // And the package's own camera line shows the new unit price.
      await page.goto("/package-builder");
      await expect(page.getByTestId("package-home")).toContainText("IPC2102");
    } finally {
      await request.post(`${MOCK}/__mock/builder-price`, { data: {} });
      await revalidate(request, ["listing"]);
    }
  });

  test("ready-made (#563): a sold-out part never appears in a package; no camera left hides the card", async ({
    page,
    request,
  }) => {
    const stock = (product: string, state?: string) =>
      request.post(`${MOCK}/__mock/stock?product=${product}${state ? `&state=${state}` : ""}`);
    try {
      await page.goto("/package-builder");
      const home = page.getByTestId("package-home");
      await expect(home).toContainText("Hikvision IPC2102");
      // The indoor camera sells out: the package swaps to the equivalent in stock.
      await stock("prod_2", "out");
      await revalidate(request, ["listing"]);
      await page.goto("/package-builder");
      await expect(home).toBeVisible();
      await expect(home).not.toContainText("Hikvision IPC2102");
      await expect(home).toContainText("Uniview IPC2106");
      // No indoor camera in stock at all: the ready-made packages that need one are not offered
      // (never a package with a sold-out part), and the rest of the hub still works.
      await stock("prod_6", "out");
      await revalidate(request, ["listing"]);
      await page.goto("/package-builder");
      await expect(page.getByTestId("package-home")).toHaveCount(0);
      await expect(page.getByTestId("package-shop")).toHaveCount(0);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const text = await page.locator("main").innerText();
      expect(text).not.toMatch(/Hikvision IPC2102|Uniview IPC2106/);
    } finally {
      await stock("prod_2");
      await stock("prod_6");
      await revalidate(request, ["listing"]);
    }
    await page.goto("/package-builder");
    await expect(page.getByTestId("package-home")).toContainText("Hikvision IPC2102");
  });

  test("builder: sidebar total equals the engine total after a pick and after a count change", async ({
    page,
    request,
  }) => {
    const answers = { place: "office", cameras: { indoor: 6, outdoor: 4 } };
    await page.goto(`/package-builder/cctv?p=${p({ answers, picks: {}, step: 4 })}`);
    const total = page.locator("aside").getByTestId("package-total");
    expect(taka(await total.innerText())).toBe(await engineTotal(request, { answers, picks: {} }));
    // A different pick, compared again.
    const picks = { recorder: { variant_id: "variant_30", quantity: 1 } };
    await page.goto(`/package-builder/cctv?p=${p({ answers, picks, step: 4 })}`);
    expect(taka(await total.innerText())).toBe(await engineTotal(request, { answers, picks }));
  });

  test("360 px package sheet: focus stays inside while open, Esc closes and returns focus", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 760 });
    await page.goto("/package-builder/cctv");
    const opener = page.getByRole("button", { name: "Show your package" });
    await opener.click();
    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press("Tab");
      expect(await sheet.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(opener).toBeFocused();
  });

  test("বাংলা Quick quote at 360 px: Bangla, no sideways scroll, package sheet", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 760 });
    await page.goto("/bn/package-builder/quick-quote");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("সিসিটিভি");
    await expect(page.getByTestId("package-total")).toContainText("৳");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      360,
    );

    await page.goto("/bn/package-builder/cctv");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      360,
    );
    await page.getByRole("button", { name: "আপনার প্যাকেজ দেখুন" }).click();
    const sheet = page.getByRole("dialog", { name: "আপনার প্যাকেজ" });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByTestId("quote-note")).toContainText("অর্ডার");
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
  });

  test("recorder step (#588): incompatible recorder is visible, disabled, unselectable by click or keyboard, and announces its reason in EN and বাংলা", async ({
    page,
  }) => {
    const state = {
      answers: { place: "office", cameras: { indoor: 6, outdoor: 4 } },
      picks: {},
      step: 4,
    };
    const cases = [
      {
        prefix: "",
        reason: "8 channels: you have 10 cameras",
        viewport: { width: 1440, height: 900 },
      },
      {
        prefix: "/bn",
        reason: "8 চ্যানেল: আপনার 10টি ক্যামেরা",
        viewport: { width: 1440, height: 900 },
      },
      {
        prefix: "",
        reason: "8 channels: you have 10 cameras",
        viewport: { width: 390, height: 844 },
      },
      {
        prefix: "/bn",
        reason: "8 চ্যানেল: আপনার 10টি ক্যামেরা",
        viewport: { width: 390, height: 844 },
      },
    ];
    for (const c of cases) {
      await page.setViewportSize(c.viewport);
      await page.goto(`${c.prefix}/package-builder/cctv?p=${p(state)}`);
      const recorders = page.getByTestId("options-recorder");
      await expect(recorders).toHaveAttribute("aria-busy", "false");

      const compatibleRadio = recorders.locator('[data-option="variant_30"]').getByRole("radio");
      const incompatibleCard = recorders.locator('[data-option="variant_31"]');
      const incompatibleRadio = incompatibleCard.getByRole("radio");

      // Visible, greyed-out/disabled, and announces the reason via aria-describedby.
      await expect(incompatibleCard).toBeVisible();
      await expect(incompatibleCard).toContainText(c.reason);
      await expect(incompatibleRadio).toBeDisabled();
      await expect(incompatibleRadio).not.toBeChecked();
      const describedBy = await incompatibleRadio.getAttribute("aria-describedby");
      expect(describedBy).toBeTruthy();
      await expect(incompatibleCard.locator(`[id="${describedBy}"]`)).toHaveText(c.reason);
      await expect(incompatibleRadio).toHaveAccessibleDescription(c.reason);

      // Cannot be selected by clicking the disabled option card.
      await expect(compatibleRadio).toBeChecked();
      await incompatibleCard.click({ force: true });
      await expect(incompatibleRadio).not.toBeChecked();
      await expect(compatibleRadio).toBeChecked();

      // Cannot be selected by keyboard arrows or Space from the active radio.
      await compatibleRadio.focus();
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Space");
      await expect(incompatibleRadio).not.toBeChecked();
      await expect(compatibleRadio).toBeChecked();

      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        c.viewport.width,
      );
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test("no axe violations, EN and বাংলা", async ({ page }) => {
    const steps = [4, 5, 6, 7].map(
      (step) =>
        `/package-builder/cctv?p=${p({ answers: { place: "office", cameras: { indoor: 6, outdoor: 4 } }, picks: {}, step })}`,
    );
    for (const path of [...PAGES, ...PAGES.map((x) => `/bn${x}`), ...steps]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.getByTestId("quote-note").first()).toBeVisible();
      expect([path, await axeViolations(page)]).toEqual([path, []]);
    }
  });
});
