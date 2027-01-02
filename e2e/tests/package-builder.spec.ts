import { createHmac } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import {
  addFromProductPage,
  axeViolations,
  axeSource,
  expectRoomForBar,
  freshen,
  sendAddsTwice,
} from "./helpers.ts";

// CCTV Package Builder, customer flow (issues 575, 578, 582) against the mock's builder routes
// (e2e/mock/builder.ts). The builder is off for both clients: every page is a 404 and nothing
// links to it. Switched on in the published theme, the hub, Quick quote and the builder work,
// with prices only from the API. Runs alone (project "package-builder"): the switch changes the
// header and sitemap of the whole shop.

/** axe-core in the page, for the checks that need its colour-contrast rule on. */
const axeAAReady = (page: Page) => page.evaluate(axeSource);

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
  await revalidate(request, ["theme", "settings"]);
  // The switch is part of the theme, served stale once after a publish (issue 1454).
  await freshen(request, ["/", ...PAGES, ...PAGES.map((x) => `/bn${x}`)]);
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

  test("a press that the network repeats adds the package once, the next press adds another (issue 2083)", async ({
    page,
  }) => {
    const presses = await sendAddsTwice(page);
    for (const packages of [1, 2]) {
      await page.goto("/package-builder/quick-quote", { waitUntil: "networkidle" });
      const summary = page.getByTestId("package-summary");
      await expect(summary.getByTestId("package-total")).toContainText("৳");
      await summary.getByRole("button", { name: "Add package to cart" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.goto("/cart");
      await expect(page.getByTestId("cart-package")).toHaveCount(packages);
    }
    expect(presses()).toBe(2);
  });

  // The drawer lives in the locale layout, which sends the browser only the texts it lists: a
  // missing one shows as "cart.packagePart" (issue 1716).
  for (const [prefix, add, part] of [
    ["", "Add package to cart", "Part of a package: change or remove it in the cart"],
    ["/bn", "প্যাকেজ কার্টে যোগ করুন", "প্যাকেজের অংশ: কার্টে গিয়ে বদলান বা সরান"],
  ] as const) {
    test(`${prefix || "/en"} cart drawer: every package part shows its text and quantity (issue 1716)`, async ({
      page,
    }) => {
      await page.goto(`${prefix}/package-builder/quick-quote`);
      const summary = page.getByTestId("package-summary");
      await expect(summary.getByTestId("package-total")).toContainText("৳");
      await summary.getByRole("button", { name: add }).click();
      const drawer = page.getByRole("dialog");
      await expect(drawer).toBeVisible();
      const lines = drawer.getByTestId("drawer-line");
      await expect(lines.first()).toBeVisible();
      for (const line of await lines.all()) {
        await expect(line.getByText(part, { exact: true })).toBeVisible();
        await expect(line.getByText(/^× [1-9]\d*$/)).toBeVisible();
      }
      // No raw message key anywhere in the drawer.
      expect(await drawer.innerText()).not.toMatch(/\bcart\.\w/);
    });
  }

  // The builder's add reloads the page's data (`refresh`), which must not start the wait again.
  test.describe("the drawer's script is late or missing", () => {
    const drawerToast = (page: Page) =>
      page.getByTestId("toast").filter({ hasText: "Added to your cart" });
    const openBuilder = async (page: Page) => {
      await page.goto("/package-builder/quick-quote", { waitUntil: "networkidle" });
      const summary = page.getByTestId("package-summary");
      await expect(summary.getByTestId("package-total")).toContainText("৳");
      return summary.getByRole("button", { name: "Add package to cart" });
    };

    test("a late script: the message after two seconds, and no drawer later", async ({ page }) => {
      const add = await openBuilder(page);
      let arrived = 0;
      await page.route(/\/_next\/static\/.+\.js/, async (route) => {
        await new Promise((r) => setTimeout(r, 4000));
        await route.continue();
        arrived++;
      });
      await add.click();
      await expect(drawerToast(page)).toBeVisible();
      expect(arrived).toBe(0);
      await expect.poll(() => arrived, { timeout: 10_000 }).toBeGreaterThan(0);
      await page.waitForTimeout(1000);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(drawerToast(page)).toHaveCount(1);
    });

    test("no script: one message, also after a second add", async ({ page }) => {
      const add = await openBuilder(page);
      await page.route(/\/_next\/static\/.+\.js/, (r) => r.fulfill({ status: 404, body: "" }));
      await add.click();
      await expect(drawerToast(page)).toHaveCount(1);
      const count = page.getByTestId("cart-count").first();
      const once = await count.getAttribute("data-count");
      await add.click();
      await expect(count).not.toHaveAttribute("data-count", once!);
      await page.waitForTimeout(1000);
      await expect(drawerToast(page)).toHaveCount(1);
    });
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
    // The installation is never a cart line or in the total (#1328); priced by bands, it is said
    // under the parts total as paid at installation (#592).
    await expect(
      group.getByTestId("cart-package-line").filter({ hasText: "Installation" }),
    ).toHaveCount(0);
    await expect(group.locator("footer")).not.toContainText("Installation");
    await expect(group.getByTestId("cart-package-installation")).toContainText(
      "Not part of this order",
    );
    await expect(group).toContainText("Stock checked just now");
    // The parts have no quantity or remove controls of their own.
    await expect(group.getByRole("spinbutton")).toHaveCount(0);
    const edit = group.getByRole("link", { name: "Edit in builder" });
    await expect(edit).toHaveAttribute("href", /\/package-builder\/cctv\?p=/);
    await group.getByRole("button", { name: /^Remove package/ }).click();
    await expect(page.getByRole("heading", { name: "Your cart is empty", level: 1 })).toBeVisible();
  });

  // Issue 1775: the package's camera and the same camera on its own share one stock.
  test("cart: a product in the package and on its own says which line has to go down, and to what", async ({
    page,
  }) => {
    await page.goto("/package-builder/quick-quote");
    const summary = page.getByTestId("package-summary");
    await summary.getByRole("button", { name: "Add package to cart" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    const id = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
    const { cart } = (await (await page.request.get(`${MOCK}/store/carts/${id}`)).json()) as {
      cart: { items: { variant_id: string; product_id: string; quantity: number }[] };
    };
    const { variant_id, product_id, quantity: inPackage } = cart.items[0]!;
    const added = await page.request.post(`${MOCK}/store/carts/${id}/line-items`, {
      data: { variant_id, quantity: 3 },
    });
    expect(added.status()).toBe(200);
    const stock = (query = "") =>
      page.request.post(`${MOCK}/__mock/stock?product=${product_id}${query}`);
    const issue = page.getByTestId("line-stock");
    try {
      const left = inPackage + 1;
      await stock(`&state=low&left=${left}`);
      await page.goto("/bn/cart");
      await expect(issue).toHaveText(
        `আপনার প্যাকেজেরগুলো ধরে মাত্র ${left}টি বাকি। চালিয়ে যেতে এই পণ্যের পরিমাণ কমিয়ে 1 করুন।`,
      );
      await page.goto("/cart");
      // One message, on the line of its own: the package is not the one to change.
      await expect(issue).toHaveText(
        `Only ${left} left, including the ones in your package. Lower this item to 1 to continue.`,
      );
      const line = page.getByTestId("cart-line");
      await line.getByRole("button", { name: "Decrease quantity" }).click();
      await expect(issue).toHaveCount(0);
      await expect(page.locator("a[aria-disabled=true]", { hasText: "Checkout" })).toHaveCount(0);

      await stock(`&state=low&left=${inPackage}`);
      await page.reload();
      await expect(issue).toHaveText(
        `Only ${inPackage} left, and your package needs them. Remove this item to continue.`,
      );
      await page
        .getByRole("button", { name: /^Remove / })
        .last()
        .click();
      await expect(issue).toHaveCount(0);
    } finally {
      await stock();
    }
  });

  test("order summary and checkout show the package as one line, EN and বাংলা, desktop and mobile (#1351)", async ({
    page,
  }) => {
    await page.goto("/package-builder/quick-quote");
    const summary = page.getByTestId("package-summary");
    await expect(summary.getByTestId("package-total")).toContainText("৳");
    await summary.getByRole("button", { name: "Add package to cart" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    try {
      const checks: [string, { width: number; height: number }, string][] = [
        ["", { width: 1440, height: 900 }, "CCTV package · Home / flat · 4 cameras (7 items)"],
        [
          "/bn",
          { width: 1440, height: 900 },
          "সিসিটিভি প্যাকেজ · বাসা / ফ্ল্যাট · 4টি ক্যামেরা (7টি পণ্য)",
        ],
        ["", { width: 390, height: 844 }, "CCTV package · Home / flat · 4 cameras (7 items)"],
        [
          "/bn",
          { width: 390, height: 844 },
          "সিসিটিভি প্যাকেজ · বাসা / ফ্ল্যাট · 4টি ক্যামেরা (7টি পণ্য)",
        ],
      ];
      for (const [prefix, viewport, expectedText] of checks) {
        await page.setViewportSize(viewport);
        await page.goto(`${prefix}/cart`);
        const cartPkgTotal = (
          await page.getByTestId("cart-package").locator("footer").innerText()
        ).match(/৳[\d,]+/)![0];
        const cartSummaryLine = page.getByTestId("summary-package");
        await expect(cartSummaryLine).toHaveCount(1);
        await expect(cartSummaryLine).toContainText(expectedText);
        await expect(cartSummaryLine).toContainText(cartPkgTotal);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          viewport.width,
        );

        await page.goto(`${prefix}/checkout`);
        const checkoutSummaryLine = page.getByTestId("summary-package");
        await expect(checkoutSummaryLine).toHaveCount(1);
        await expect(checkoutSummaryLine).toContainText(expectedText);
        await expect(checkoutSummaryLine).toContainText(cartPkgTotal);
        // Individual parts are collapsed into the single package line, not listed separately.
        await expect(page.getByTestId("summary-quantity")).toHaveCount(1);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          viewport.width,
        );
      }
    } finally {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/cart");
      const remove = page.getByTestId("cart-package").getByRole("button", {
        name: /^Remove package/,
      });
      if (await remove.count()) await remove.click();
    }
  });

  test("cart PDF quote (issue 1564): one link per package, the PDF total is the cart group total, EN and বাংলা, 1440 and 390, keyboard", async ({
    page,
    request,
  }) => {
    const taka = (t: string) => Number(t.replace(/[^0-9]/g, ""));
    // Installation priced by phone (owner, 16 Dec, issue 1328): no amount, so the PDF total is the
    // parts total, like the cart group's. (Bands: the test "totals (#592)" below.)
    await request.post(`${MOCK}/__mock/builder-install-mode`, { data: { mode: "phone" } });
    await page.goto("/package-builder/quick-quote");
    await page
      .getByTestId("package-summary")
      .getByRole("button", { name: "Add package to cart" })
      .click();
    await expect(page.getByRole("dialog")).toBeVisible();
    try {
      const checks: [string, number, number, string][] = [
        ["", 1440, 900, "Download PDF quote of this cart"],
        ["/bn", 1440, 900, "কার্টের PDF কোটেশন ডাউনলোড"],
        ["", 390, 844, "Download PDF quote of this cart"],
        ["/bn", 390, 844, "কার্টের PDF কোটেশন ডাউনলোড"],
      ];
      for (const [prefix, width, height, name] of checks) {
        await page.setViewportSize({ width, height });
        await page.goto(`${prefix}/cart`);
        const group = page.getByTestId("cart-package");
        const groupTotal = taka((await group.locator("footer").innerText()).match(/৳[\d,]+/)![0]);
        const link = page.getByTestId("summary-package-pdf");
        await expect(link).toHaveCount(1);
        await expect(link).toHaveText(name);
        // Keyboard: the link takes focus and shows the focus ring.
        await link.focus();
        await expect(link).toBeFocused();
        expect(await link.evaluate((el) => getComputedStyle(el).outlineStyle !== "none")).toBe(
          true,
        );
        const href = (await link.getAttribute("href"))!;
        expect(href).toMatch(/^\/api\/builder\/quote\?locale=(en|bn)&p=/);
        const res = await request.get(href);
        expect(res.status()).toBe(200);
        expect(res.headers()["content-type"]).toBe("application/pdf");
        const pdf = (await res.body()).toString();
        expect(pdf).toContain(`total=${groupTotal} locale=${prefix ? "bn" : "en"}`);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        );
      }
      // The file really downloads from the link.
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/cart");
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByTestId("summary-package-pdf").click(),
      ]);
      expect(download.suggestedFilename()).toMatch(/\.pdf$/);

      // The builder off: the package stays in the cart, the link goes.
      await publish(request, null);
      await page.goto("/cart");
      await expect(page.getByTestId("summary-package")).toHaveCount(1);
      await expect(page.getByTestId("summary-package-pdf")).toHaveCount(0);
      await page.goto("/bn/cart");
      await expect(page.getByTestId("summary-package-pdf")).toHaveCount(0);
    } finally {
      await request.post(`${MOCK}/__mock/builder-install-mode`);
      await publish(request, { flags: { package_builder: true } });
      await revalidate(request, ["builder"]);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/cart");
      const remove = page.getByTestId("cart-package").getByRole("button", {
        name: /^Remove package/,
      });
      if (await remove.count()) await remove.click();
    }
  });

  test("cart PDF quote (issue 1564): no link for a cart without a package", async ({
    page,
    isMobile,
  }) => {
    const drawer = await addFromProductPage(page, "/hikvision-ipc2102-4mp", isMobile);
    await expect(drawer).toBeVisible();
    await page.goto("/cart");
    await expect(page.getByTestId("summary-package")).toHaveCount(0);
    await expect(page.getByTestId("summary-package-pdf")).toHaveCount(0);
    await expect(page.locator('a[href*="/api/builder/quote"]')).toHaveCount(0);
  });

  test("cart package (#203): keyboard, visible focus and AA contrast, EN and বাংলা at 1440, 834 and 390", async ({
    page,
  }) => {
    const axeAA = (selector: string) =>
      page.evaluate(async (sel) => {
        const axe = (
          window as unknown as {
            axe: {
              run(
                c: Element,
                o: object,
              ): Promise<{ violations: { id: string; nodes: unknown[] }[] }>;
            };
          }
        ).axe;
        // Every WCAG 2 A/AA rule on the package group, colour contrast included.
        const { violations } = await axe.run(document.querySelector(sel)!, {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
        });
        return violations.map((v) => v.id);
      }, selector);
    for (const prefix of ["", "/bn"]) {
      for (const width of [1440, 834, 390]) {
        // A new shopper each time: an empty cart, then one package.
        await page.context().clearCookies();
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        await page.goto(`${prefix}/package-builder/quick-quote`);
        await page
          .getByTestId("package-summary")
          .getByRole("button")
          .filter({ hasText: /Add package|কার্টে/ })
          .first()
          .click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await page.goto(`${prefix}/cart`);
        const group = page.getByTestId("cart-package");
        await expect(group).toBeVisible();
        // The page's own rules (contrast is checked below, on the group).
        expect([prefix, width, await axeViolations(page)]).toEqual([prefix, width, []]);
        await axeAAReady(page);
        expect([prefix, width, await axeAA('[data-testid="cart-package"]')]).toEqual([
          prefix,
          width,
          [],
        ]);
        // Tab order: Edit in builder, then Remove package, each with a visible focus ring.
        const edit = group.getByRole("link").first();
        const remove = group.getByRole("button", { name: /^(Remove package|পুরো প্যাকেজ সরান)/ });
        await edit.focus();
        for (const target of [edit, remove]) {
          await expect(target).toBeFocused();
          const ring = await target.evaluate((e) => {
            const s = getComputedStyle(e);
            return [s.outlineStyle, parseFloat(s.outlineWidth)] as const;
          });
          expect(ring[0]).not.toBe("none");
          expect(ring[1]).toBeGreaterThanOrEqual(2);
          await page.keyboard.press("Tab");
        }
        // Space/Enter on the keyboard reaches the actions: Edit follows its link.
        await edit.focus();
        await page.keyboard.press("Enter");
        await expect(page).toHaveURL(/\/package-builder\/cctv\?p=/);
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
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
      .getByRole("button", { name: /^Remove package/ })
      .click();
    await expect(page.getByRole("heading", { name: "Your cart is empty", level: 1 })).toBeVisible();
  });

  test("phone: Edit in builder then Add all from the bar replaces the package (#1343)", async ({
    page,
  }) => {
    await page.goto("/package-builder/quick-quote");
    const summary = page.getByTestId("package-summary");
    await expect(summary.getByTestId("package-total")).toContainText("৳");
    await summary.getByRole("button", { name: "Add package to cart" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/cart");
    await expect(page.getByTestId("cart-package")).toHaveCount(1);
    await page.getByTestId("cart-package").getByRole("link", { name: "Edit in builder" }).click();
    await expect(page).toHaveURL(/\/package-builder\/cctv\?p=/);
    // Step 7 on a phone: the bar's button is the only Add all to cart.
    const bar = page.getByTestId("phone-package-bar");
    while (await bar.getByRole("button", { name: "Next" }).isVisible()) {
      await bar.getByRole("button", { name: "Next" }).click();
    }
    await expect(page.getByRole("button", { name: "Add all to cart" })).toHaveCount(1);
    await bar.getByRole("button", { name: "Add all to cart" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.goto("/cart");
    await expect(page.getByTestId("cart-package")).toHaveCount(1);
    await page
      .getByTestId("cart-package")
      .getByRole("button", { name: /^Remove package/ })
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
      await expect(group.getByRole("button", { name: /^Remove (?!package)/ })).toHaveCount(0);
    } finally {
      await stock();
      await page.goto("/cart");
      await page
        .getByTestId("cart-package")
        .getByRole("button", { name: /^Remove package/ })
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
      `/package-builder/cctv?p=${p({ answers: { place: "home", cameras: { indoor: 2, outdoor: 2 } }, picks: {}, step: 3 })}`,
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
      `/package-builder/cctv?p=${p({ answers: { place: "warehouse", cameras: { indoor: 2, outdoor: 1 } }, picks: {}, step: 3 })}`,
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
    // The full builder opens with the same wishes (own recorder lives on step 1).
    await summary.getByRole("link", { name: "Customise in full builder" }).click();
    await page.getByRole("button", { name: "Place", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "I have a recorder (DVR / XVR / NVR)" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "8 channels" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  test("What matters most: Cameras-step chips keep tap order, re-price via API, survive reload, absent on the Recorder step", async ({
    page,
  }) => {
    await page.goto(
      `/package-builder/cctv?p=${p({ answers: { place: "home", cameras: { indoor: 2, outdoor: 2 } }, picks: {}, step: 3 })}`,
    );
    const field = page.getByTestId("priorities");
    const side = page.locator("aside").getByTestId("package-summary");
    const total = side.getByTestId("package-total");
    const baseTotal = await total.innerText();

    await expect(page.getByTestId("spare-channels-note")).toContainText(
      "Planning to add cameras later? Ask us for a recorder with spare channels.",
    );
    await expect(field.getByRole("button", { name: /Talk & siren/i })).toHaveCount(0);

    // Priority chips keep tap order and re-price the package from the API.
    await field.getByRole("button", { name: /Sharper picture/ }).click();
    await expect(field.getByRole("button", { name: /Sharper picture/ })).toContainText("1");
    await expect(total).not.toHaveText(baseTotal);
    const qualityTotal = await total.innerText();

    await field.getByRole("button", { name: /Lowest price/ }).click();
    await expect(field.getByRole("button", { name: /Sharper picture/ })).toContainText("1");
    await expect(field.getByRole("button", { name: /Lowest price/ })).toContainText("2");

    await field.getByRole("button", { name: /Same brand throughout/ }).click();
    await expect(field.getByRole("button", { name: /Same brand throughout/ })).toContainText("3");

    await field.getByRole("button", { name: /Sharper picture/ }).click();
    await expect(field.getByRole("button", { name: /Lowest price/ })).toContainText("1");
    await expect(field.getByRole("button", { name: /Same brand throughout/ })).toContainText("2");
    await expect(total).toHaveText(baseTotal);

    // Wish chips in the same row also change the package via the API.
    await field.getByRole("button", { name: "Record sound", exact: true }).click();
    await expect(field.getByRole("button", { name: "Record sound", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(total).toHaveText(qualityTotal);

    await field.getByRole("button", { name: "Colour picture at night", exact: true }).click();
    await expect(side.locator('[data-check="preference"]')).toBeVisible();

    // Reload keeps priority order and wishes.
    await page.reload();
    await expect(field.getByRole("button", { name: /Lowest price/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(field.getByRole("button", { name: /Lowest price/ })).toContainText("1");
    await expect(field.getByRole("button", { name: /Same brand throughout/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(field.getByRole("button", { name: /Same brand throughout/ })).toContainText("2");
    await expect(field.getByRole("button", { name: "Record sound", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(
      field.getByRole("button", { name: "Colour picture at night", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");

    // The Recorder step no longer shows the chips.
    await page.getByRole("button", { name: /Next: Recorder/ }).click();
    await expect(page.getByTestId("priorities")).toHaveCount(0);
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

  test("leads (issue 610): book a site survey with the package, talk to an engineer from the hub, EN and বাংলা", async ({
    page,
    request,
  }) => {
    type Lead = {
      kind: string;
      name: string;
      phone: string;
      area: string;
      locale: string;
      request?: { answers: { place: string } };
    };
    const lastLead = async () =>
      ((await (await request.get(`${MOCK}/__mock/builder-leads`)).json()) as { leads: Lead[] })
        .leads[0]!;
    const installMode = (mode?: "phone") =>
      request.post(`${MOCK}/__mock/builder-install-mode`, mode ? { data: { mode } } : {});
    const review = `/package-builder/cctv?p=${p({ answers: { place: "office", cameras: { indoor: 3, outdoor: 1 } }, picks: {}, step: 7 })}`;
    try {
      await survey(request, { mode: "free" });
      await page.goto(review);
      await page.getByTestId("survey-button").click();
      const dialog = page.getByRole("dialog", { name: "Book a site survey" });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText("Your package is sent with this request.");
      // S-06 validation: required fields, then an 11-digit 01… mobile.
      await dialog.getByRole("button", { name: "Send request" }).click();
      await expect(dialog.getByText("This field is required").first()).toBeVisible();
      await dialog.getByLabel("Your name").fill("Rahim Uddin");
      await dialog.getByLabel("Mobile number").fill("0123");
      await dialog.getByLabel("Area").fill("Mirpur 10, Dhaka");
      await dialog.getByRole("button", { name: "Send request" }).click();
      await expect(
        dialog.getByText("Enter a valid mobile number (01XXXXXXXXX)").first(),
      ).toBeVisible();
      await dialog.getByLabel("Mobile number").fill("01712-345678");
      await dialog.getByRole("button", { name: "Send request" }).click();
      await expect(dialog.getByTestId("lead-number")).toHaveText(/^R-\d{4}-\d{5}$/);
      await expect(dialog).toContainText("Our team will call you on 01712345678.");
      expect(await lastLead()).toMatchObject({
        kind: "site_survey",
        name: "Rahim Uddin",
        phone: "01712345678",
        area: "Mirpur 10, Dhaka",
        locale: "en",
        request: { answers: { place: "office" } },
      });
      await dialog.getByRole("button", { name: "Done" }).click();
      await expect(dialog).toHaveCount(0);

      // The hub's Talk to an engineer, in Bangla: no package.
      await page.goto("/bn/package-builder");
      await page.getByTestId("hub-engineer").click();
      const bn = page.getByRole("dialog", { name: "ইঞ্জিনিয়ারের সাথে কথা বলুন" });
      await expect(bn).toBeVisible();
      await expect(bn).not.toContainText("আপনার প্যাকেজটি");
      await bn.getByLabel("আপনার নাম").fill("করিম");
      await bn.getByLabel("মোবাইল নম্বর").fill("01812345678");
      await bn.getByLabel("এলাকা").fill("উত্তরা");
      await bn.getByRole("button", { name: "অনুরোধ পাঠান" }).click();
      await expect(bn.getByTestId("lead-number")).toHaveText(/^R-\d{4}-\d{5}$/);
      const hubLead = await lastLead();
      expect(hubLead).toMatchObject({ kind: "engineer", locale: "bn", area: "উত্তরা" });
      expect(hubLead.request).toBeUndefined();

      // The factory card books a survey.
      await page.goto("/package-builder");
      await expect(page.getByTestId("factory-survey")).toHaveText("Book site survey");

      // Installation priced over the phone: Talk to an engineer, not the interim hotline and
      // WhatsApp buttons (issue 1328).
      await installMode("phone");
      await page.goto(review);
      const service = page.getByTestId("review").locator('[data-group="service"]');
      await expect(service.getByTestId("installation-ask")).toHaveText("Talk to an engineer");
      await expect(service.locator('a[href^="tel:"], a[href*="wa.me"]')).toHaveCount(0);
      await service.getByTestId("installation-ask").click();
      await expect(page.getByRole("dialog", { name: "Talk to an engineer" })).toBeVisible();
    } finally {
      await installMode();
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

  test("PDF quote: the screen total is the PDF total, in the page's language (#597, #595)", async ({
    page,
    request,
  }) => {
    const answers = { place: "office", cameras: { indoor: 6, outdoor: 4 } };
    for (const prefix of ["", "/bn"]) {
      await page.goto(`${prefix}/package-builder/cctv?p=${p({ answers, picks: {}, step: 7 })}`);
      const side = page.locator("aside");
      await expect(side.getByTestId("package-summary")).toHaveAttribute("data-status", "ok");
      const link = side.getByRole("link", {
        name: prefix ? "PDF কোটেশন ডাউনলোড" : "Download PDF quote",
      });
      const href = await link.getAttribute("href");
      expect(href).toMatch(/^\/api\/builder\/quote\?locale=(en|bn)&p=/);
      const res = await request.get(href!);
      expect(res.status()).toBe(200);
      expect(res.headers()["content-type"]).toBe("application/pdf");
      expect(res.headers()["content-disposition"]).toMatch(/^attachment/);
      const pdf = (await res.body()).toString();
      const screen = taka(await side.getByTestId("package-total").innerText());
      expect(pdf).toContain(`total=${screen} locale=${prefix ? "bn" : "en"}`);
    }
  });

  test("totals (#592): priced by bands, review total = PDF total = the cart's package with installation; parts = cart group = what the order charges, EN and বাংলা", async ({
    page,
    request,
  }) => {
    const answers = { place: "home", cameras: { indoor: 2, outdoor: 2 } };
    const engine = (await (
      await request.post(`${MOCK}/store/builder/cctv/evaluate`, { data: { answers, picks: {} } })
    ).json()) as { totals: { items: number; installation: number | null; total: number } };
    const { items: parts, installation, total } = engine.totals;
    // Bands (the mock's default): the installation has an amount and is in the builder's total.
    expect(installation).toBeGreaterThan(0);
    expect(total).toBe(parts + installation!);
    const pdfTotal = async (href: string | null) => {
      const res = await request.get(href!);
      expect(res.status()).toBe(200);
      return Number(/total=(\d+)/.exec((await res.body()).toString())![1]);
    };
    const phone = `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
    try {
      // The review screen, the sidebar and their PDF.
      await page.goto(`/package-builder/cctv?p=${p({ answers, picks: {}, step: 7 })}`);
      const side = page.locator("aside");
      await expect(side.getByTestId("package-summary")).toHaveAttribute("data-status", "ok");
      expect(taka(await page.getByTestId("review-total").innerText())).toBe(total);
      expect(taka(await side.getByTestId("package-total").innerText())).toBe(total);
      expect(taka(await side.getByTestId("package-items").innerText())).toBe(parts);
      expect(
        await pdfTotal(
          await side.getByRole("link", { name: "Download PDF quote" }).getAttribute("href"),
        ),
      ).toBe(total);
      await side.getByRole("button", { name: "Add package to cart" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();

      const words = [
        ["", "Installation", "Paid at installation. Not part of this order.", "Total"],
        ["/bn", "ইনস্টলেশন", "ইনস্টলেশনের সময় পেমেন্ট করবেন। এই অর্ডারের মধ্যে এটি ধরা নেই।", "মোট"],
      ] as const;
      for (const [prefix, label, note, totalLabel] of words) {
        await page.goto(`${prefix}/cart`);
        const group = page.getByTestId("cart-package");
        // The parts: the group's total, first, as before.
        expect(taka((await group.locator("footer").innerText()).match(/৳[\d,]+/)![0])).toBe(parts);
        // Under it the installation, for information, and the figure the builder and the PDF show.
        const said = group.getByTestId("cart-package-installation");
        await expect(said).toContainText(label);
        await expect(said).toContainText(note);
        expect(taka((await said.innerText()).match(/৳[\d,]+/)![0])).toBe(installation);
        expect(taka(await group.getByTestId("cart-package-with-installation").innerText())).toBe(
          total,
        );
        const row = page.getByTestId("summary-package");
        expect(taka(await row.getByTestId("summary-package-amount").innerText())).toBe(parts);
        await expect(row.getByTestId("summary-package-installation")).toContainText(note);
        expect(taka(await row.getByTestId("summary-package-with-installation").innerText())).toBe(
          total,
        );
        expect(
          await pdfTotal(await page.getByTestId("summary-package-pdf").getAttribute("href")),
        ).toBe(total);
        // What is paid: the cart's total is the parts only.
        const payable = page
          .locator("dt", { hasText: new RegExp(`^${totalLabel}$`) })
          .locator("xpath=following-sibling::dd");
        expect(taka(await payable.innerText())).toBe(parts);

        await page.goto(`${prefix}/checkout`);
        const line = page.getByTestId("summary-package");
        expect(taka(await line.getByTestId("summary-package-amount").innerText())).toBe(parts);
        await expect(line.getByTestId("summary-package-installation")).toContainText(note);
        expect(taka(await line.getByTestId("summary-package-with-installation").innerText())).toBe(
          total,
        );
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          1440,
        );
      }

      // The cart itself and the order placed from it: the parts, no installation line or amount.
      const cartId = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
      const { cart } = (await (await request.get(`${MOCK}/store/carts/${cartId}`)).json()) as {
        cart: { item_total: number; items: { metadata?: { package?: unknown } }[] };
      };
      expect(cart.item_total).toBe(parts);
      expect(cart.items.every((i) => i.metadata?.package)).toBe(true);
      await page.goto("/checkout");
      await page.getByLabel("Full name").fill("Rahim Ahmed");
      await page.getByLabel("Mobile number").fill(phone);
      await page.getByRole("radio", { name: /Store pickup/i }).check();
      await page.getByLabel(/I agree to the/).check();
      await page.getByRole("button", { name: "Place Order" }).click();
      await expect(page).toHaveURL(/order-confirmed/);
      const { orders } = (await (
        await request.get(`${MOCK}/__mock/orders?phone=${phone}`)
      ).json()) as {
        orders: { item_total: number; shipping_total: number; total: number; items: unknown[] }[];
      };
      expect(orders).toHaveLength(1);
      expect(orders[0]!.item_total).toBe(parts);
      expect(orders[0]!.total - orders[0]!.shipping_total).toBe(parts);
      expect(orders[0]!.items).toHaveLength(cart.items.length);
      // The confirmation says the installation under the total, in the cart's words (issue 2106).
      const told = page.getByTestId("order-installations");
      await expect(told).toContainText("Paid at installation. Not part of this order.");
      expect(taka((await told.innerText()).match(/৳[\d,]+/)![0])).toBe(installation);
      await page.goto("/bn/order-confirmed");
      await expect(told).toContainText("এই অর্ডারের মধ্যে এটি ধরা নেই।");
    } finally {
      await page.goto("/cart");
      const remove = page.getByTestId("cart-package").getByRole("button", {
        name: /^Remove package/,
      });
      if (await remove.count()) await remove.click();
    }
  });

  test("checkout (#592): a package part that sells out before Place Order stops the order, and the cart names the part and the fix", async ({
    page,
  }) => {
    const phone = `017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
    await page.goto("/package-builder/quick-quote");
    const summary = page.getByTestId("package-summary");
    await expect(summary.getByTestId("package-total")).toContainText("৳");
    await summary.getByRole("button", { name: "Add package to cart" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    const cartId = (await page.context().cookies()).find((c) => c.name === "tn_cart")!.value;
    const cart = (await (await page.request.get(`${MOCK}/store/carts/${cartId}`)).json()) as {
      cart: {
        items: {
          variant_id: string;
          product_id: string;
          product_title: string;
          metadata?: { package?: { role: string } };
        }[];
      };
    };
    const recorder = cart.cart.items.find((i) => i.metadata?.package?.role === "recorder")!;
    const stock = (query = "") =>
      page.request.post(`${MOCK}/__mock/stock?product=${recorder.product_id}${query}`);
    try {
      // The cart was fine when the shopper left it: checkout opens and the form is filled.
      await page.goto("/checkout");
      await page.getByLabel("Full name").fill("Rahim Ahmed");
      await page.getByLabel("Mobile number").fill(phone);
      await page.getByRole("radio", { name: /Store pickup/i }).check();
      await page.getByLabel(/I agree to the/).check();
      // The last recorder goes while they type: the order is refused and the shop says so.
      await page.request.post(`${MOCK}/__mock/carts/${cartId}/sold-out`, {
        data: { variants: [recorder.variant_id] },
      });
      await stock("&state=out");
      await page.getByRole("button", { name: "Place Order" }).click();
      // It names the part (issue 2106).
      await expect(page.getByText(/^Not enough in stock: .* in your cart\.$/)).toContainText(
        recorder.product_title,
      );
      await expect(page).not.toHaveURL(/order-confirmed/);
      const res = await page.request.get(`${MOCK}/__mock/orders?phone=${phone}`);
      expect(((await res.json()) as { orders: unknown[] }).orders).toHaveLength(0);
      // "Review your cart": the package is kept whole, the part is named, and the fix is the
      // builder (it swaps the part) or removing the package.
      await page.goto("/cart");
      const group = page.getByTestId("cart-package");
      await expect(group.getByTestId("cart-package-line")).toHaveCount(cart.cart.items.length);
      const gone = group
        .getByTestId("cart-package-line")
        .filter({ has: page.getByTestId("line-stock") });
      await expect(gone).toHaveCount(1);
      await expect(gone).toContainText(recorder.product_title);
      await expect(gone.getByTestId("line-stock")).toHaveText("Out of stock now.");
      await expect(group.getByRole("alert")).toContainText("Edit the package in the builder");
      await expect(group.getByRole("link", { name: "Edit in builder" })).toHaveAttribute(
        "href",
        /\/package-builder\/cctv\?p=/,
      );
      await expect(group.getByRole("button", { name: /^Remove package/ })).toBeVisible();
      await expect(page.locator("a[aria-disabled=true]", { hasText: "Checkout" })).not.toHaveCount(
        0,
      );
    } finally {
      await stock();
      await page.request.post(`${MOCK}/__mock/carts/${cartId}/sold-out`, { data: {} });
      await page.goto("/cart");
      const remove = page.getByTestId("cart-package").getByRole("button", {
        name: /^Remove package/,
      });
      if (await remove.count()) await remove.click();
    }
  });

  test("tablet 834 px (#572): all 7 steps walked with Next, EN and বাংলা: no sideways scroll, the package sheet opens, Next and Add clear the bar", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 834, height: 1194 });
    const answers = { place: "home", cameras: { indoor: 2, outdoor: 2 } };
    const stepNow = () => {
      const value = new URL(page.url()).searchParams.get("p");
      if (!value) return 0;
      return (JSON.parse(Buffer.from(value, "base64url").toString()) as { step: number }).step;
    };
    const words = [
      ["", /^Next: /, "Show your package", "Your package", "Add all to cart"],
      ["/bn", /^পরের ধাপ: /, "আপনার প্যাকেজ দেখুন", "আপনার প্যাকেজ", "সব কার্টে যোগ করুন"],
    ] as const;
    try {
      for (const [prefix, next, open, sheetName, add] of words) {
        // A new shopper each time: an empty cart for the package added on step 7.
        await page.context().clearCookies();
        await page.goto(`${prefix}/package-builder/cctv?p=${p({ answers, picks: {}, step: 1 })}`);
        for (let step = 1; step <= 7; step++) {
          const at = `${prefix || "/en"} step ${step}`;
          await expect.poll(stepNow, { message: at }).toBe(step);
          await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
          // The phone bar is gone, the sidebar is not shown: the tablet bar carries the package.
          await expect(page.getByTestId("phone-package-bar")).toBeHidden();
          await expect(page.locator("aside")).toBeHidden();
          const bar = page.getByRole("button", { name: open });
          await expect(bar).toBeVisible();
          await expect(bar).toContainText("৳");
          expect([at, await page.evaluate(() => document.documentElement.scrollWidth)]).toEqual([
            at,
            834,
          ]);
          // The package sheet: opens from the bar with the total, fits, and Esc closes it.
          await bar.click();
          const sheet = page.getByRole("dialog", { name: sheetName });
          await expect(sheet).toBeVisible();
          await expect(sheet.getByTestId("package-total")).toContainText("৳");
          expect([at, await page.evaluate(() => document.documentElement.scrollWidth)]).toEqual([
            at,
            834,
          ]);
          await page.keyboard.press("Escape");
          await expect(sheet).toHaveCount(0);
          // The step's main action, scrolled to the end of the page, is clear of the bar.
          const action =
            step < 7
              ? page.getByRole("button", { name: next })
              : page.getByTestId("review").getByRole("button", { name: add });
          await expect(action, at).toBeVisible();
          await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
          const [box, barBox] = [await action.boundingBox(), await bar.boundingBox()];
          expect(box!.y + box!.height, at).toBeLessThanOrEqual(barBox!.y + 0.5);
          await action.click();
        }
        // Step 7's action added the package.
        await expect(page.getByRole("dialog")).toContainText("NVR4131");
      }
    } finally {
      await page.setViewportSize({ width: 1440, height: 900 });
    }
  });

  test("quick quote (#572): from the hub, one tap gives a priced package and the second adds it; with the customer's own place and budget it is four", async ({
    page,
  }) => {
    let taps = 0;
    const tap = async (l: import("@playwright/test").Locator) => {
      taps++;
      await l.click();
    };
    const summary = page.getByTestId("package-summary");
    // The default answers: hub → Quick quote (1) → Add (2).
    await page.goto("/package-builder");
    await tap(page.getByRole("link", { name: "Get a quick price" }).first());
    await expect(page).toHaveURL(/\/package-builder\/quick-quote$/);
    await expect(summary).toHaveAttribute("data-status", "ok");
    await expect(summary.getByTestId("package-total")).toContainText("৳");
    expect(taps).toBe(1);
    await tap(summary.getByRole("button", { name: "Add package to cart" }));
    await expect(page.getByRole("dialog")).toContainText("NVR4131");
    expect(taps).toBe(2);

    // The customer's own place and budget, counted from the hub: hub → Quick quote, place,
    // budget, add = 4, one more than the three counted on the Quick quote page itself.
    await page.context().clearCookies();
    taps = 0;
    await page.goto("/package-builder");
    await tap(page.getByRole("link", { name: "Get a quick price" }).first());
    await tap(page.getByRole("button", { name: /^Shop/ }));
    await expect(summary.getByTestId("package-total")).toContainText("৳");
    await tap(page.getByRole("button", { name: /30,000/ }));
    await expect(page.getByTestId("budget-status")).toBeVisible();
    await tap(summary.getByRole("button", { name: "Add package to cart" }));
    await expect(page.getByRole("dialog")).toContainText("NVR4131");
    expect(taps).toBe(4);
  });

  test("360 px package sheet: focus stays inside while open, Esc closes and returns focus", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 760 });
    await page.goto("/package-builder/cctv");
    const opener = page.getByTestId("phone-package-bar").getByRole("button", { name: /cameras/ });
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
    await page
      .getByTestId("phone-package-bar")
      .getByRole("button", { name: /ক্যামেরা/ })
      .click();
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

  // ---- Issue 585: the Cameras step -----------------------------------------------------------

  const camerasState = (extra: object = {}) =>
    p({
      answers: { place: "home", cameras: { indoor: 2, outdoor: 2 } },
      picks: {},
      step: 3,
      ...extra,
    });

  test("cameras step (#585): a sold-out camera is listed, cannot be chosen and offers Notify me, EN and বাংলা", async ({
    page,
  }) => {
    for (const [prefix, reason, notify] of [
      ["", "Out of stock", "Notify me"],
      ["/bn", "স্টকে নেই", "স্টকে এলে জানান"],
    ] as const) {
      await page.goto(`${prefix}/package-builder/cctv?p=${camerasState()}`);
      await expect(page.getByTestId("options-cameras")).toHaveAttribute("aria-busy", "false");
      // The sold-out camera suits both groups (#1344): check it in the outdoor one.
      const cameras = page.getByTestId("camera-group-outdoor");
      const out = cameras.locator('[data-option="variant_0"]');
      await expect(out).toContainText(reason);
      const radio = out.getByRole("radio");
      await expect(radio).toBeDisabled();
      // Not by click, not by keyboard.
      await out.click({ force: true });
      await expect(radio).not.toBeChecked();
      const inStock = cameras.locator('[data-option="variant_3"]').getByRole("radio");
      await inStock.focus();
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowDown");
      await expect(radio).not.toBeChecked();
      // Notify me goes to the product page's form (the card's link), in this language.
      const link = out.getByTestId("notify-me");
      await expect(link).toContainText(notify);
      await expect(link).toHaveAttribute("href", new RegExp(`^${prefix}/[a-z0-9-]+#notify$`));
      // In-stock cameras have no Notify me.
      await expect(
        cameras.locator('[data-option="variant_6"]').getByTestId("notify-me"),
      ).toHaveCount(0);
    }
  });

  test("cameras step (#585): choosing a camera changes the line and the total", async ({
    page,
  }) => {
    await page.goto(`/package-builder/cctv?p=${camerasState()}`);
    const side = page.locator("aside").getByTestId("package-summary");
    await side.getByTestId("package-lines-toggle").click();
    await expect(side.getByTestId("package-lines")).toContainText("Hikvision IPC2102");
    const total = side.getByTestId("package-total");
    const before = await total.innerText();
    await expect(page.getByTestId("options-cameras")).toHaveAttribute("aria-busy", "false");
    // Outdoors (#1344): the outdoor line is the new model, indoors keeps the engine's camera.
    const outdoor = page.getByTestId("camera-group-outdoor");
    await outdoor.locator('[data-option="variant_6"]').getByRole("radio").check();
    await expect(side.getByTestId("package-lines")).toContainText("Uniview IPC2106");
    await expect(side.getByTestId("package-lines")).not.toContainText("EZVIZ IPC2103");
    await expect(side.getByTestId("package-lines")).toContainText("Hikvision IPC2102");
    await expect(total).not.toHaveText(before);
    // The recorder check ran again for the new package (it is still there and passes).
    await expect(side.locator('[data-check="recorder_channels"]')).toHaveAttribute(
      "data-level",
      "ok",
    );
    // A reload keeps the pick (it is in the link).
    await page.reload();
    await expect(
      page
        .getByTestId("camera-group-outdoor")
        .locator('[data-option="variant_6"]')
        .getByRole("radio"),
    ).toBeChecked();
    await expect(
      page
        .getByTestId("camera-group-indoor")
        .locator('[data-option="variant_2"]')
        .getByRole("radio"),
    ).toBeChecked();
    await side.getByTestId("package-lines-toggle").click();
    // One more camera: the pick was for that count, so the engine picks again.
    await page.getByRole("button", { name: "One more camera (Indoor)" }).click();
    await expect(side.getByTestId("package-lines")).toContainText("EZVIZ IPC2103");
  });

  test("cameras step (#1344): indoor and outdoor groups with their counts, badges and a pick each, EN and বাংলা", async ({
    page,
  }) => {
    for (const [prefix, indoorLabel, outdoorLabel, match, value] of [
      [
        "",
        "Indoor · 2 cameras",
        "Outdoor · 2 cameras",
        "In stock · best match",
        "Best value · 382 sold",
      ],
      [
        "/bn",
        "ভেতরে · 2টি ক্যামেরা",
        "বাইরে · 2টি ক্যামেরা",
        "স্টকে আছে · সবচেয়ে মানানসই",
        "সেরা ভ্যালু · 382টি বিক্রি",
      ],
    ] as const) {
      await page.goto(`${prefix}/package-builder/cctv?p=${camerasState()}`);
      await expect(page.getByTestId("options-cameras")).toHaveAttribute("aria-busy", "false");
      const indoor = page.getByTestId("camera-group-indoor");
      const outdoor = page.getByTestId("camera-group-outdoor");
      await expect(indoor.locator("legend").first()).toHaveText(indoorLabel);
      await expect(outdoor.locator("legend").first()).toHaveText(outdoorLabel);
      // Each group lists only the cameras that suit it: the indoor-only one is not outdoors.
      await expect(indoor.locator('[data-option="variant_2"]')).toBeVisible();
      await expect(outdoor.locator('[data-option="variant_2"]')).toHaveCount(0);
      await expect(indoor.locator('[data-option="variant_3"]')).toHaveCount(0);
      // Badges from the API, one per camera.
      await expect(
        indoor.locator('[data-option="variant_2"]').getByTestId("option-badge"),
      ).toHaveText(match);
      await expect(
        outdoor.locator('[data-option="variant_6"]').getByTestId("option-badge"),
      ).toHaveText(value);
      await expect(
        outdoor.locator('[data-option="variant_0"]').getByTestId("option-badge"),
      ).toHaveCount(0);
      // Each group has its own pick: the engine's camera is chosen in each.
      await expect(indoor.locator('[data-option="variant_2"]').getByRole("radio")).toBeChecked();
      await expect(outdoor.locator('[data-option="variant_3"]').getByRole("radio")).toBeChecked();
    }
    // Only indoor cameras: one group.
    await page.goto(
      `/package-builder/cctv?p=${p({ answers: { place: "home", cameras: { indoor: 3, outdoor: 0 } }, picks: {}, step: 3 })}`,
    );
    await expect(page.getByTestId("camera-group-indoor")).toBeVisible();
    await expect(page.getByTestId("camera-group-outdoor")).toHaveCount(0);
  });

  test("cameras step (#1344): an indoor camera picked for every camera raises the mount check", async ({
    page,
  }) => {
    // An older link: one model (the indoor-only camera) for all four, two of them outdoors.
    await page.goto(
      `/package-builder/cctv?p=${camerasState({ picks: { cameras: [{ variant_id: "variant_2", quantity: 4 }] } })}`,
    );
    const side = page.locator("aside").getByTestId("package-summary");
    await expect(side.locator('[data-check="camera_mount"]')).toHaveAttribute("data-level", "warn");
    await expect(side.locator('[data-check="camera_mount"]')).toContainText(
      "not made for outdoors",
    );
    // Picking an outdoor camera for the outdoor group clears it.
    await page
      .getByTestId("camera-group-outdoor")
      .locator('[data-option="variant_3"]')
      .getByRole("radio")
      .check();
    await expect(side.locator('[data-check="camera_mount"]')).toHaveCount(0);
  });

  test("package summary (issue 1342): desktop sidebar starts collapsed and toggles with keyboard; phone sheet stays open", async ({
    page,
  }) => {
    for (const [prefix, showRe, hideRe] of [
      ["", /^Show (\d+) items?$/, /^Hide (\d+) items?$/],
      ["/bn", /^(\d+)টি পণ্য দেখুন$/, /^(\d+)টি পণ্য লুকান$/],
    ] as const) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`${prefix}/package-builder/cctv?p=${camerasState()}`);
      const side = page.locator("aside").getByTestId("package-summary");
      const toggle = side.getByTestId("package-lines-toggle");
      await expect(toggle).toBeVisible();
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await expect(side.getByTestId("package-lines")).toHaveCount(0);
      // Totals, checks and actions stay visible; no EMI line.
      await expect(side.getByTestId("package-total")).toContainText("৳");
      // All passing: the checks fold behind one line (18 Dec); a problem keeps them open.
      await expect(
        side.getByTestId("package-checks-toggle").or(side.getByTestId("package-checks")).first(),
      ).toBeVisible();
      await expect(side).not.toContainText(/\bEMI\b/i);
      const label = (await toggle.innerText()).trim();
      const match = label.match(showRe);
      expect(match).not.toBeNull();
      const count = Number(match![1]);
      expect(count).toBeGreaterThan(0);

      // Keyboard open: aria-expanded flips, focus stays on the toggle, all items appear.
      await toggle.focus();
      await page.keyboard.press("Enter");
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await expect(toggle).toBeFocused();
      await expect(toggle).toHaveText(hideRe);
      await expect(side.getByTestId("package-lines").locator("li")).toHaveCount(count);

      // Keyboard close: collapses again and keeps focus on the toggle.
      await page.keyboard.press("Space");
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await expect(toggle).toBeFocused();
      await expect(side.getByTestId("package-lines")).toHaveCount(0);
    }

    // Phone package sheet (PM-02): item list stays open by default, without the sidebar toggle.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/package-builder/cctv?p=${camerasState()}`);
    await page
      .getByTestId("phone-package-bar")
      .getByRole("button", { name: /cameras/ })
      .click();
    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();
    await expect(sheet.getByTestId("package-lines")).toBeVisible();
    await expect(sheet.getByTestId("package-lines-toggle")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test("cameras step (issue 1376): it follows System, and resolution chips narrow the list", async ({
    page,
  }) => {
    await page.goto(`/package-builder/cctv?p=${camerasState()}`);
    const list = page.getByTestId("options-cameras");
    const all = list.locator("[data-option]");
    await expect(all.first()).toBeVisible();
    const before = await all.count();
    const chips = page.getByTestId("camera-filters");
    await chips.getByRole("button", { name: "4 MP", exact: true }).click();
    await expect(chips.getByRole("button", { name: "4 MP", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect.poll(() => all.count()).toBeLessThan(before);
    await chips.getByRole("button", { name: "4 MP", exact: true }).click();
    await expect.poll(() => all.count()).toBe(before);
    // Back goes to System (step 2), which now comes before Cameras.
    await page.getByRole("button", { name: /Back: System/ }).click();
    await expect(page.getByRole("button", { name: "System", exact: true })).toHaveAttribute(
      "aria-current",
      "step",
    );
  });

  test("cameras step (#585): more cameras than the picked recorder takes turns the checks to blocked", async ({
    page,
  }) => {
    const state = p({
      answers: { place: "home", cameras: { indoor: 4, outdoor: 4 } },
      picks: { recorder: { variant_id: "variant_31", quantity: 1 } },
      step: 3,
    });
    await page.goto(`/package-builder/cctv?p=${state}`);
    const side = page.locator("aside").getByTestId("package-summary");
    await expect(side).toHaveAttribute("data-status", "ok");
    await expect(side.locator('[data-check="recorder_channels"]')).toHaveAttribute(
      "data-level",
      "ok",
    );
    await page.getByRole("button", { name: "One more camera (Indoor)" }).click();
    await expect(side).toHaveAttribute("data-status", "blocked");
    await expect(side.locator('[data-check="recorder_channels"]')).toHaveAttribute(
      "data-level",
      "block",
    );
  });

  test("phones (#585, #578): the cameras choices and the Hero C widget fit 390 px, with 44 px targets", async ({
    page,
    request,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/package-builder/cctv?p=${camerasState()}`);
    const cameras = page.getByTestId("options-cameras");
    await expect(cameras).toHaveAttribute("aria-busy", "false");
    const notify = cameras
      .getByTestId("camera-group-outdoor")
      .locator('[data-option="variant_0"]')
      .getByTestId("notify-me");
    await expect(notify).toBeVisible();
    expect((await notify.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    // Both camera groups and their badges fit the phone (#1344).
    await expect(cameras.getByTestId("camera-group-indoor")).toBeVisible();
    await expect(cameras.getByTestId("option-badge").first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    try {
      await publish(request, { hero: "c", flags: { package_builder: true } });
      await page.goto("/");
      const widget = page.getByTestId("hero-quote");
      await expect(widget).toBeVisible();
      await expect(widget.getByTestId("hero-quote-price")).toContainText("৳");
      for (const b of await widget.getByRole("button").all())
        expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(40);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        390,
      );
    } finally {
      await publish(request, { flags: { package_builder: true } });
      await page.setViewportSize({ width: 1440, height: 900 });
    }
  });

  // ---- Issue 848: Shop by place tiles open the builder with the place answered ---------------

  for (const prefix of ["", "/bn"] as const) {
    test(`${prefix || "/en"} home: Shop by place opens the builder on System with the place set (issue 848)`, async ({
      page,
    }) => {
      const bn = prefix === "/bn";
      await page.goto(prefix || "/");
      const row = page.getByRole("region", {
        name: bn ? "জায়গা অনুযায়ী কিনুন" : "Shop by place",
      });
      // The builder's own places and labels.
      const tiles = row.getByRole("link");
      await expect(tiles).toHaveCount(4);
      await expect(tiles.nth(0)).toContainText(bn ? "বাসা / ফ্ল্যাট" : "Home / flat");
      await expect(tiles.nth(0)).toContainText(bn ? "2–6টি ক্যামেরা" : "2–6 cameras");
      await expect(tiles.nth(3)).toContainText(bn ? "কারখানা / ভবন" : "Factory / building");
      expect(await row.innerText()).not.toMatch(/[০-৯]/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        page.viewportSize()!.width,
      );

      await tiles.nth(1).click(); // Shop
      await page.waitForURL((u) => u.pathname === `${prefix}/package-builder/cctv`);
      const state = JSON.parse(
        Buffer.from(new URL(page.url()).searchParams.get("p")!, "base64url").toString("utf8"),
      ) as { step: number; answers: { place: string; cameras: object } };
      expect(state.step).toBe(2);
      expect(state.answers).toMatchObject({ place: "shop", cameras: { indoor: 3, outdoor: 1 } });
      await expect(
        page.getByRole("button", { name: bn ? "সিস্টেম" : "System", exact: true }),
      ).toHaveAttribute("aria-current", "step");
    });
  }

  // ---- Issue 595: Change links on the Review step --------------------------------------------

  test("review (#595): each Change link returns to its step with the answers kept, EN and বাংলা", async ({
    page,
  }) => {
    const stepOf = (url: string) =>
      (
        JSON.parse(
          Buffer.from(new URL(url).searchParams.get("p")!, "base64url").toString("utf8"),
        ) as { step: number; answers: { cameras: { indoor: number } }; picks: object }
      ).step;
    const state = p({
      answers: {
        place: "office",
        cameras: { indoor: 6, outdoor: 4 },
        recording: "motion",
        installation: { choice: "self" },
      },
      picks: {
        cameras: [{ variant_id: "variant_6", quantity: 10 }],
        recorder: { variant_id: "variant_30", quantity: 1 },
        disk: { variant_id: "variant_11", quantity: 1 },
      },
      step: 7,
    });
    for (const prefix of ["", "/bn"]) {
      // Group, the step number it goes back to, then what that step still shows.
      const cases = [
        { group: "cameras", step: 3 },
        { group: "recording", step: 4 },
        { group: "cabling", step: 6 },
        { group: "service", step: 6 },
      ] as const;
      for (const c of cases) {
        await page.goto(`${prefix}/package-builder/cctv?p=${state}`);
        const section = page.getByTestId("review").locator(`[data-group="${c.group}"]`);
        await section.locator("button").first().click();
        await expect.poll(() => stepOf(page.url()), { message: c.group }).toBe(c.step);
        // The answers are still in the link and on the screen.
        if (c.group === "cameras") {
          await expect(page.getByTestId("count-indoor")).toHaveText("6");
          await expect(page.getByTestId("count-outdoor")).toHaveText("4");
          // One model for every camera: chosen in both groups (#1344).
          for (const group of ["camera-group-indoor", "camera-group-outdoor"]) {
            await expect(
              page.getByTestId(group).locator('[data-option="variant_6"]').getByRole("radio"),
            ).toBeChecked();
          }
        }
        if (c.group === "recording") {
          await expect(
            page
              .getByTestId("options-recorder")
              .locator('[data-option="variant_30"]')
              .getByRole("radio"),
          ).toBeChecked();
        }
        if (c.group === "cabling" || c.group === "service") {
          // Delivery only was chosen: the review's service line says so again.
          await expect(page.locator("aside").getByTestId("package-summary")).toContainText(
            prefix ? /আপনি বসাবেন/ : "you install",
          );
        }
        const decoded = JSON.parse(
          Buffer.from(new URL(page.url()).searchParams.get("p")!, "base64url").toString("utf8"),
        ) as {
          answers: { recording?: string; cameras: { indoor: number } };
          picks: Record<string, unknown>;
        };
        expect(decoded.answers.recording).toBe("motion");
        expect(decoded.answers.cameras.indoor).toBe(6);
        expect(Object.keys(decoded.picks).sort()).toEqual(["cameras", "disk", "recorder"]);
      }
    }
  });

  // ---- Issue 578: Quick quote ----------------------------------------------------------------

  test("quick quote (#578): the default answers give a package in three taps: place, budget, add", async ({
    page,
  }) => {
    await page.goto("/package-builder/quick-quote");
    const summary = page.getByTestId("package-summary");
    // Zero taps: the default answers are already priced.
    await expect(summary.getByTestId("package-total")).toContainText("৳");
    let taps = 0;
    const tap = async (l: import("@playwright/test").Locator) => {
      taps++;
      await l.click();
    };
    await tap(page.getByRole("button", { name: /^Shop/ }));
    await expect(summary.getByTestId("package-total")).toContainText("৳");
    await tap(page.getByRole("button", { name: /30,000/ }));
    await expect(page.getByTestId("budget-status")).toBeVisible();
    await tap(summary.getByRole("button", { name: "Add package to cart" }));
    await expect(page.getByRole("dialog")).toContainText("NVR4131");
    expect(taps).toBeLessThanOrEqual(3);
    await page.goto("/cart");
    await expect(page.getByRole("link", { name: /Network Video Recorder/ }).first()).toBeVisible();
  });

  test("quick quote (#578): the budget is respected when the package fits, and says why when it cannot", async ({
    page,
  }) => {
    await page.goto("/package-builder/quick-quote");
    const summary = page.getByTestId("package-summary");
    const total = summary.getByTestId("package-items");
    const status = page.getByTestId("budget-status");
    const taka = (t: string) => Number(t.replace(/[^0-9]/g, ""));

    // The parts only (installation is priced by phone): four cameras and a recorder cost more than
    // 20,000, and the page says why it still shows them.
    await page.getByRole("button", { name: /20,000/ }).click();
    await expect(status).toBeVisible();
    expect(taka(await total.innerText())).toBeGreaterThan(20_000);
    await expect(status).toContainText("Parts above your budget");
    await expect(status).toContainText("installation is not counted");
    await expect(status).toContainText("lowest-priced complete set");

    // Fewer spots and the customer's own recorder bring it under: now it is inside the budget.
    for (const spot of [/Main gate/, /Front door/, /Parking/])
      await page.getByRole("button", { name: spot }).click();
    await page.getByRole("button", { name: "I already have a recorder" }).click();
    await expect(page.getByTestId("camera-count")).toContainText("1 camera");
    await expect(async () => {
      expect(taka(await total.innerText())).toBeLessThanOrEqual(20_000);
    }).toPass();
    await expect(status).toContainText("Parts within your budget");
    // No limit: no verdict at all.
    await page.getByRole("button", { name: "No limit" }).click();
    await expect(status).toHaveCount(0);
  });

  test("quick quote (#578): the compact widget sits in Hero C on the home page, priced by the API, EN and বাংলা", async ({
    page,
    request,
  }) => {
    const quote = async (place: string, indoor: number, outdoor: number) =>
      (
        (await (
          await request.post(`${MOCK}/store/builder/cctv/quick-quote`, {
            data: { place, indoor, outdoor },
          })
        ).json()) as { totals: { total: number } }
      ).totals.total;
    try {
      await publish(request, { hero: "c", flags: { package_builder: true } });
      for (const prefix of ["", "/bn"]) {
        // Server actions are POSTs with a next-action header: a plain visit makes none.
        let actions = 0;
        page.on("request", (r) => {
          if (r.headers()["next-action"]) actions++;
        });
        await page.goto(prefix || "/");
        const widget = page.getByTestId("hero-quote");
        await expect(widget).toBeVisible();
        expect([prefix, await axeViolations(page)]).toEqual([prefix, []]);
        await expect(widget.getByRole("heading", { level: 2 })).toContainText(
          prefix ? "সিসিটিভির দাম" : "CCTV price",
        );
        const price = widget.getByTestId("hero-quote-price");
        // Default kit: home, four cameras.
        await expect(price).toContainText(
          String(await quote("home", 2, 2)).replace(/\B(?=(\d{3})+$)/g, ","),
        );
        // The starting kit's price came with the page: nothing was asked yet.
        await page.waitForTimeout(800);
        expect(actions).toBe(0);
        // A different place and one more camera: the API's price for exactly that kit.
        await widget.getByRole("button", { name: prefix ? "অফিস" : "Office" }).click();
        await widget
          .getByRole("button", { name: prefix ? "একটি ক্যামেরা বেশি" : "One more camera" })
          .click();
        await expect(widget.getByTestId("hero-quote-count")).toHaveText("5");
        const want = await quote("office", 3, 2);
        await expect(async () => {
          const got = Number((await price.innerText()).replace(/[^0-9]/g, ""));
          expect(got).toBe(want);
        }).toPass();
        // "See my package" opens the builder's review with the same answers.
        const cta = widget.getByRole("link", {
          name: prefix ? "আমার প্যাকেজ দেখুন" : "See my package",
        });
        const href = (await cta.getAttribute("href"))!;
        expect(href).toContain(`${prefix}/package-builder/cctv?p=`);
        const state = JSON.parse(
          Buffer.from(new URL(href, "http://x").searchParams.get("p")!, "base64url").toString(
            "utf8",
          ),
        ) as { answers: { place: string; cameras: object }; step: number };
        expect(state.answers).toEqual({ place: "office", cameras: { indoor: 3, outdoor: 2 } });
        expect(state.step).toBe(7);
        await cta.click();
        await expect(page.getByTestId("review")).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          1440,
        );
      }
      // Builder off: Hero C keeps its banners and has no widget.
      await publish(request, { hero: "c" });
      await page.goto("/");
      await expect(page.getByTestId("hero-quote")).toHaveCount(0);
    } finally {
      await publish(request, { flags: { package_builder: true } });
    }
  });

  test("step 1 (issue 1335): already-have recorder + channels, site location in band mode only, answers survive reload", async ({
    page,
    request,
  }) => {
    const setInstallMode = (mode?: "band" | "phone") =>
      request.post(`${MOCK}/__mock/builder-install-mode`, mode ? { data: { mode } } : {});

    try {
      await setInstallMode("band");
      await page.goto(
        `/package-builder/cctv?p=${p({ answers: { place: "home", cameras: { indoor: 4, outdoor: 2 } }, picks: {}, step: 1 })}`,
      );
      const side = page.locator("aside").getByTestId("package-summary");

      // Place card subtitles are shown; "Replace old cameras" is never built.
      await expect(page.getByRole("button", { name: /Home \/ flat/ })).toContainText(
        "Gate, door, parking",
      );
      await expect(page.getByRole("button", { name: /Shop/ })).toContainText(
        "Counter, entrance, store",
      );
      await expect(page.locator("main")).not.toContainText(/Replace old cameras/i);

      // "I have a recorder (DVR / XVR / NVR)" drops recorder + disk and checks channel count.
      // The package lines are folded: open them, see the recorder and its disk, then see both go.
      await side.getByTestId("package-lines-toggle").click();
      const lines = side.getByTestId("package-lines").locator("li");
      await expect(side.getByTestId("package-lines")).toContainText("Network Video Recorder");
      const before = await lines.count();
      await page.getByRole("button", { name: "I have a recorder (DVR / XVR / NVR)" }).click();
      await expect(side.getByTestId("package-lines")).not.toContainText("Network Video Recorder");
      // The recorder and the disk are both gone from the package.
      await expect(lines).toHaveCount(before - 2);
      await page.getByRole("button", { name: "4 channels" }).click();
      await expect(side).toHaveAttribute("data-status", "blocked");
      await expect(side.locator('[data-check="recorder_channels"]')).toHaveAttribute(
        "data-level",
        "block",
      );
      await page.getByRole("button", { name: "8 channels" }).click();
      await expect(side).toHaveAttribute("data-status", "ok");

      // Band mode: "Where is the site?" is shown on step 1 and sets outside_dhaka.
      const siteLoc = page.getByTestId("site-location");
      await expect(siteLoc).toBeVisible();
      await siteLoc.getByRole("button", { name: "Outside Dhaka" }).click();
      await expect(side).toContainText("Travel outside Dhaka is quoted separately");

      // Answers are kept in ?p= and survive a reload.
      await page.reload();
      await expect(
        page.getByRole("button", { name: "I have a recorder (DVR / XVR / NVR)" }),
      ).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByRole("button", { name: "8 channels" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await expect(
        page.getByTestId("site-location").getByRole("button", { name: "Outside Dhaka" }),
      ).toHaveAttribute("aria-pressed", "true");

      // Step 4 has no own-recorder checkbox; step 6 no longer asks outside Dhaka.
      await page.getByRole("button", { name: "Nothing, a new system" }).click();
      await page.getByRole("button", { name: "Recorder", exact: true }).click();
      await expect(page.locator('main input[type="checkbox"]')).toHaveCount(0);
      await page.locator("main").getByRole("button", { name: "Accessories", exact: true }).click();
      await expect(page.locator("main")).not.toContainText("The site is outside Dhaka");

      // Phone mode: "Where is the site?" is hidden on step 1 and step 6.
      await setInstallMode("phone");
      await page.goto(
        `/package-builder/cctv?p=${p({ answers: { place: "home", cameras: { indoor: 2, outdoor: 2 } }, picks: {}, step: 1 })}`,
      );
      await expect(page.getByTestId("site-location")).toHaveCount(0);
      await page.locator("main").getByRole("button", { name: "Accessories", exact: true }).click();
      await expect(page.locator("main")).not.toContainText("The site is outside Dhaka");

      // Phone viewport (360 px), EN and বাংলা: no sideways scroll.
      await setInstallMode("band");
      await page.setViewportSize({ width: 360, height: 760 });
      const step1Query = `?p=${p({ answers: { place: "home", cameras: { indoor: 2, outdoor: 2 } }, picks: {}, step: 1 })}`;
      for (const path of [
        `/package-builder/cctv${step1Query}`,
        `/bn/package-builder/cctv${step1Query}`,
      ]) {
        await page.goto(path);
        await expect(page.getByTestId("already-have")).toBeVisible();
        await expect(page.getByTestId("site-location")).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          360,
        );
      }
    } finally {
      await setInstallMode("band");
    }
  });

  test("step 4 (#1335): the own-recorder note has a Change link back to step 1, EN and বাংলা", async ({
    page,
  }) => {
    const state = {
      answers: {
        place: "home",
        cameras: { indoor: 2, outdoor: 2 },
        has_recorder: true,
        recorder_channels: 8,
      },
      picks: {},
      step: 4,
    };
    for (const [prefix, change] of [
      ["", "Change Place"],
      ["/bn", "জায়গা বদলান"],
    ] as const) {
      await page.goto(`${prefix}/package-builder/cctv?p=${p(state)}`);
      // No recorder to choose: the note, and the way back.
      await expect(page.getByTestId("options-recorder")).toHaveCount(0);
      await page.getByRole("button", { name: change }).click();
      await expect(page.getByTestId("already-have")).toBeVisible();
      // The answer is still there on step 1: the own recorder and its 8 channels.
      await expect(
        page.getByTestId("already-have").getByRole("button", { pressed: true }).first(),
      ).toBeVisible();
      await expect(page.getByTestId("own-channels")).toBeVisible();
      await expect(
        page.getByTestId("own-channels").getByRole("button", { pressed: true }),
      ).toHaveCount(1);
    }
  });

  test("step 1 (18 Dec): a place brings its cameras; the panel is a sample until Cameras", async ({
    page,
  }) => {
    await page.goto(
      `/package-builder/cctv?p=${p({ answers: { place: "home", cameras: { indoor: 2, outdoor: 2 } }, picks: {}, step: 1 })}`,
    );
    const side = page.locator("aside").getByTestId("package-summary");
    await expect(side.getByRole("heading", { name: "Starting package (sample)" })).toBeVisible();
    await expect(side.getByTestId("package-preview-note")).toBeVisible();
    await expect(side.getByRole("button", { name: "Add package to cart" })).toHaveCount(0);
    await expect(side.getByTestId("package-preview-next")).toHaveText("Next: System");
    await page.getByRole("button", { name: /^Office Reception/ }).click();
    await expect(page.locator("main header p").first()).toContainText("8 cameras");
    await page.getByRole("button", { name: /^Factory/ }).click();
    await expect(page.locator("main header p").first()).toContainText("16 cameras");
    await page.locator("main").getByRole("button", { name: "Cameras", exact: true }).click();
    await expect(side.getByRole("heading", { name: "Your package" })).toBeVisible();
    await expect(side.getByRole("button", { name: "Add package to cart" })).toBeVisible();
  });

  // Issue 2102: the engine answers late or not at all (the mock's builder-evaluate hook).
  const engine = (request: APIRequestContext, body?: object) =>
    request.post(`${MOCK}/__mock/builder-evaluate`, body ? { data: body } : {});
  // Also when a test ends early (a time limit closes its own request context before `finally`):
  // the next test never meets a slow or failing engine.
  test.afterEach(async ({ playwright }) => {
    const api = await playwright.request.newContext();
    await api.post(`${MOCK}/__mock/builder-evaluate`);
    await api.dispose();
  });
  /** The price on screen is the engine's price for the answers in the URL, and nothing waits. */
  async function pricedForUrl(page: Page, request: APIRequestContext, phone: boolean) {
    await expect(page.locator('aside[aria-busy="true"]')).toHaveCount(0, { timeout: 15_000 });
    const { answers, picks } = JSON.parse(
      Buffer.from(new URL(page.url()).searchParams.get("p")!, "base64url").toString(),
    ) as { answers: object; picks: object };
    const total = phone
      ? page.getByTestId("phone-bar-total")
      : page.locator("aside").getByTestId("package-total");
    expect(taka(await total.innerText())).toBe(await engineTotal(request, { answers, picks }));
  }
  const office6 = (step: number) =>
    `/package-builder/cctv?p=${p({ answers: { place: "office", cameras: { indoor: 6, outdoor: 2 } }, picks: {}, step })}`;

  for (const width of [1440, 390]) {
    const phone = width < 768;
    test(`a slow price (issue 2102), ${width} px: Next before it arrives still prices the last answers`, async ({
      page,
      request,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      const next = () =>
        phone
          ? page.getByTestId("phone-package-bar").getByRole("button", { name: "Next" })
          : page
              .locator("main")
              .getByRole("button", { name: /^Next: / })
              .first();
      try {
        // Step 1: two places one after the other, then Next at once.
        await page.goto(
          `/package-builder/cctv?p=${p({ answers: { place: "home", cameras: { indoor: 2, outdoor: 2 } }, picks: {}, step: 1 })}`,
        );
        await pricedForUrl(page, request, phone);
        await engine(request, { delay: 1500 });
        await page.getByRole("button", { name: /^Office Reception/ }).click();
        // Longer than the debounce: the Office price is asked for, and is late.
        await page.waitForTimeout(500);
        await page.getByRole("button", { name: /^Factory/ }).click();
        await next().click();
        await expect(page.locator("main header p").first()).toContainText("16 cameras");
        await pricedForUrl(page, request, phone);
        const shown = phone
          ? page.getByTestId("phone-bar-total")
          : page.locator("aside").getByTestId("package-total");
        const settled = await shown.innerText();
        // The late Office answer never replaces it.
        await page.waitForTimeout(2000);
        await expect(shown).toHaveText(settled);

        // Step 6 to Review: the button says why it waits, then adds the last answers' package.
        await engine(request);
        await page.goto(office6(6));
        await pricedForUrl(page, request, phone);
        await engine(request, { delay: 2500 });
        await page
          .getByTestId("addons")
          .locator('[data-addon="rack"]')
          .getByRole("checkbox")
          .check();
        await next().click();
        const scope = phone ? page.getByTestId("phone-package-bar") : page.locator("aside");
        const waiting = scope.getByRole("button", { name: "Updating prices…" });
        await expect(waiting).toBeDisabled();
        await expect(
          scope.getByRole("button", { name: phone ? "Add all to cart" : "Add package to cart" }),
        ).toBeEnabled({ timeout: 15_000 });
        await expect(waiting).toHaveCount(0);
        await pricedForUrl(page, request, phone);
      } finally {
        await engine(request);
      }
    });

    for (const [prefix, failedText, again, add] of [
      [
        "",
        "Prices couldn't be loaded",
        "Try again",
        phone ? "Add all to cart" : "Add package to cart",
      ],
      [
        "/bn",
        "দাম আনা যায়নি",
        "আবার চেষ্টা করুন",
        phone ? "সব কার্টে যোগ করুন" : "প্যাকেজ কার্টে যোগ করুন",
      ],
    ] as const) {
      test(`a failed price (issue 2102), ${width} px ${prefix || "/en"}: a message and Try again`, async ({
        page,
        request,
      }) => {
        await page.setViewportSize({ width, height: 844 });
        try {
          await page.goto(`${prefix}${office6(6)}`);
          await pricedForUrl(page, request, phone);
          await engine(request, { fail: true });
          await page
            .getByTestId("addons")
            .locator('[data-addon="rack"]')
            .getByRole("checkbox")
            .check();
          await (
            phone
              ? page.getByTestId("phone-package-bar").getByRole("button").last()
              : page
                  .locator("main")
                  .getByRole("button", { name: /Review|রিভিউ/ })
                  .last()
          ).click();
          await expect(page.getByTestId("step-progress")).toContainText(/Review|রিভিউ/);
          const main = page.locator("main");
          // Review says so (the sidebar too, from lg up), with no stale total and no add button.
          await expect(main.getByText(failedText).first()).toBeVisible();
          const retry = main.getByRole("button", { name: again }).first();
          await expect(retry).toBeVisible();
          if (phone) {
            const bar = page.getByTestId("phone-package-bar");
            await expect(bar.getByTestId("phone-bar-total")).toHaveText("—");
            await expect(bar.getByRole("button", { name: add })).toBeDisabled();
          } else
            await expect(page.locator("aside").getByRole("button", { name: add })).toHaveCount(0);

          // Still failing: the message comes back. Working again: the last answers' package.
          // The engine is put back only after the server answered this try: the button is still
          // on screen for a moment after the click, so seeing it proves nothing.
          const answered = page.waitForResponse((r) => !!r.request().headers()["next-action"]);
          await retry.click();
          await answered;
          await expect(retry).toBeVisible();
          await engine(request);
          await retry.click();
          await expect(main.getByText(failedText)).toHaveCount(0);
          const scope = phone ? page.getByTestId("phone-package-bar") : page.locator("aside");
          await expect(scope.getByRole("button", { name: add })).toBeEnabled();
          await pricedForUrl(page, request, phone);
        } finally {
          await engine(request);
        }
      });
    }
  }

  test("sidebar (#1407): passing checks fold behind a toggle that opens and closes; a problem keeps them open", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/package-builder/cctv?p=${camerasState()}`);
    const side = page.locator("aside").getByTestId("package-summary");
    await expect(side).toHaveAttribute("data-status", "ok");
    await expect(side.getByTestId("package-storage")).toHaveCount(1);
    await expect(side).not.toContainText("answers saved automatically");
    const toggle = side.getByTestId("package-checks-toggle");
    const list = side.getByTestId("package-checks");
    await expect(toggle).toHaveText(/^All checks passed \(\d+\)$/);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(list).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(list).toBeVisible();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(list).toBeHidden();
    // A blocking check: no toggle, the list is open.
    await page.goto(
      `/package-builder/cctv?p=${camerasState({ answers: { place: "home", cameras: { indoor: 4, outdoor: 2 } }, step: 1 })}`,
    );
    await page.getByRole("button", { name: "I have a recorder (DVR / XVR / NVR)" }).click();
    await page.getByRole("button", { name: "4 channels" }).click();
    await expect(side).toHaveAttribute("data-status", "blocked");
    await expect(side.getByTestId("package-checks-toggle")).toHaveCount(0);
    await expect(side.locator('[data-check="recorder_channels"]')).toBeVisible();
  });

  test("step 1 (#1335): Warehouse and Other still build (or say what is missing); a place card can be chosen", async ({
    page,
  }) => {
    const side = page.locator("aside").getByTestId("package-summary");
    for (const [place, status] of [
      ["warehouse", "ok"],
      ["other", "incomplete"],
    ] as const) {
      await page.goto(
        `/package-builder/cctv?p=${p({ answers: { place, cameras: { indoor: 2, outdoor: 1 } }, picks: {}, step: 1 })}`,
      );
      // None of the four cards is the chosen one, the package is still built from the answers.
      await expect(page.getByRole("button", { name: /Home \/ flat/ })).toHaveAttribute(
        "aria-pressed",
        "false",
      );
      await expect(side).toHaveAttribute("data-status", status);
      await expect(page.getByTestId("already-have")).toBeVisible();
      // Choosing a card works from there.
      await page.getByRole("button", { name: /^Office Reception/ }).click();
      await expect(page.getByRole("button", { name: /^Office Reception/ })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await expect(side).toHaveAttribute("data-status", "ok");
    }
  });

  test("step 6 (#1340): cable length per camera stepper re-prices the cable line and persists in ?p=", async ({
    page,
  }) => {
    const state = {
      answers: { place: "home", cameras: { indoor: 2, outdoor: 2 }, system: "analog" },
      picks: {},
      step: 6,
    };
    await page.goto(`/package-builder/cctv?p=${p(state)}`);
    await expect(page.getByTestId("accessories-intro")).toHaveText(
      "Added automatically for 4 HD analog cameras.",
    );
    const cableRow = page.getByTestId("step-lines").locator('[data-role="cable"]');
    await expect(cableRow).toContainText("· 100 m");
    const cableBefore = await cableRow.innerText();
    const total = page.locator("aside").getByTestId("package-total");
    const totalBefore = await total.innerText();
    await expect(page.getByTestId("cable-length-text")).toHaveText(
      "≈ 25 m per camera for this place",
    );
    // P-02d: the line and its change link sit inside the cable card, once.
    await expect(cableRow.getByTestId("cable-length-line")).toBeVisible();
    await expect(page.getByTestId("cable-length-line")).toHaveCount(1);

    // The toggle points at the stepper only while it is shown.
    const toggle = page.getByRole("button", { name: "change length" });
    await expect(toggle).not.toHaveAttribute("aria-controls", /.+/);
    await toggle.click();
    await expect(page.getByRole("button", { name: "Close", exact: true })).toHaveAttribute(
      "aria-controls",
      "cable-length-stepper",
    );
    await expect(page.getByTestId("count-cable-m")).toHaveText("25 m");
    await page.getByRole("button", { name: "More: Cable per camera" }).click();
    await page.getByRole("button", { name: "More: Cable per camera" }).click();
    await expect(page.getByTestId("count-cable-m")).toHaveText("35 m");
    await expect(cableRow).toContainText("· 140 m");
    await expect(cableRow).not.toHaveText(cableBefore);
    await expect(total).not.toHaveText(totalBefore);
    await expect(page.getByTestId("cable-length-text")).toHaveText(
      "≈ 35 m per camera for this place",
    );

    // Reload keeps the chosen length in ?p=.
    await page.reload();
    await expect(page.getByTestId("cable-length-text")).toHaveText(
      "≈ 35 m per camera for this place",
    );
    await expect(cableRow).toContainText("· 140 m");
  });

  test("phone package bar (#1343): dark bar shows at 360–430 px, opens sheet, Next advances, step 7 adds to cart, no overlap", async ({
    page,
    request,
  }) => {
    const answers = { place: "home", cameras: { indoor: 2, outdoor: 2 } };
    const expectedTotal = await engineTotal(request, { answers, picks: {} });

    for (const width of [360, 390, 430]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`/package-builder/cctv?p=${p({ answers, picks: {}, step: 1 })}`);
      const bar = page.getByTestId("phone-package-bar");
      await expect(bar).toBeVisible();
      await expect(bar.getByTestId("phone-bar-total")).toContainText("৳");
      expect(taka(await bar.getByTestId("phone-bar-total").innerText())).toBe(expectedTotal);

      // No sideways scroll and no overlap with the site's bottom navigation or floating WhatsApp button.
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      const barRect = await bar.boundingBox();
      const navRect = await page.locator("nav[data-bottom-nav]").boundingBox();
      expect(barRect).not.toBeNull();
      expect(navRect).not.toBeNull();
      expect(barRect!.y + barRect!.height).toBeLessThanOrEqual(navRect!.y + 0.5);

      const waFloat = page.getByTestId("whatsapp-float");
      if ((await waFloat.count()) > 0 && (await waFloat.isVisible())) {
        const waRect = await waFloat.boundingBox();
        if (waRect) {
          const overlaps =
            waRect.x < barRect!.x + barRect!.width &&
            waRect.x + waRect.width > barRect!.x &&
            waRect.y < barRect!.y + barRect!.height &&
            waRect.y + waRect.height > barRect!.y;
          expect(overlaps).toBe(false);
        }
      }
    }

    // 390 px mobile flow: sheet opens (focus trap + Esc), Next moves a step, step 7 adds to cart.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/package-builder/cctv?p=${p({ answers, picks: {}, step: 1 })}`);
    const bar = page.getByTestId("phone-package-bar");
    // Its name is its visible text (count and total), so it satisfies label-in-name.
    const opener = bar.getByRole("button", { name: /4 cameras/ });
    await expect(opener).toHaveAttribute("aria-haspopup", "dialog");
    await expect(opener).toContainText("4 cameras");
    await opener.click();
    const sheet = page.getByRole("dialog", { name: "Your package" });
    await expect(sheet).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(opener).toBeFocused();

    // In-content Next is hidden on phones; bar Next moves from step 1 to step 2.
    await expect(page.getByRole("button", { name: /Next: System/ })).toBeHidden();
    await bar.getByRole("button", { name: "Next" }).click();
    await expect(page.getByTestId("step-progress")).toContainText("Step 2 of 7");

    // Step 7: right button becomes "Add all to cart" and opens the cart drawer.
    await page.goto(`/package-builder/cctv?p=${p({ answers, picks: {}, step: 7 })}`);
    await expect(bar.getByRole("button", { name: "Next" })).toHaveCount(0);
    await bar.getByRole("button", { name: "Add all to cart" }).click();
    await expect(page.getByRole("dialog")).toContainText("NVR4131");

    // Bangla on phone: Bangla count, Latin-digit total, Bangla Next button, no overlap.
    await page.goto(`/bn/package-builder/cctv?p=${p({ answers, picks: {}, step: 2 })}`);
    await expect(bar).toBeVisible();
    await expect(bar.getByRole("button", { name: /4টি ক্যামেরা/ })).toBeVisible();
    await expect(bar.getByRole("button", { name: "পরের ধাপ" })).toBeVisible();

    // Tablet (768 px): phone bar hides and in-content Next is visible again.
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto(`/package-builder/cctv?p=${p({ answers, picks: {}, step: 2 })}`);
    await expect(bar).toBeHidden();
    await expect(page.getByRole("button", { name: /Next: Cameras/ })).toBeVisible();
  });

  test("phone package bar (#1343): at 360 px the end of every step scrolls clear of the bar", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    const answers = { place: "home", cameras: { indoor: 2, outdoor: 2 } };
    for (const prefix of ["", "/bn"]) {
      for (let step = 1; step <= 7; step++) {
        await page.goto(`${prefix}/package-builder/cctv?p=${p({ answers, picks: {}, step })}`);
        await expect(page.getByTestId("phone-package-bar")).toBeVisible();
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        const { barTop, lowest } = await page.evaluate(() => {
          const bar = document.querySelector('[data-testid="phone-package-bar"]')!;
          let low = 0;
          for (const el of document.querySelectorAll("main *")) {
            const r = el.getBoundingClientRect();
            // Leaves only: a wrapper's box includes its own bottom padding.
            if (
              !el.children.length &&
              !bar.contains(el) &&
              r.width &&
              r.height &&
              getComputedStyle(el).position !== "fixed"
            ) {
              low = Math.max(low, r.bottom);
            }
          }
          return { barTop: bar.getBoundingClientRect().top, lowest: low };
        });
        expect(lowest, `${prefix} step ${step}, bar top ${barTop}`).toBeLessThanOrEqual(
          barTop + 0.5,
        );
      }
    }
  });

  test("phone package bar (#2507): the room kept for it is its height and the menu's", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const answers = { place: "home", cameras: { indoor: 2, outdoor: 2 } };
    for (const prefix of ["", "/bn"]) {
      for (const step of [1, 7]) {
        await page.goto(`${prefix}/package-builder/cctv?p=${p({ answers, picks: {}, step })}`);
        await expectRoomForBar(page, page.getByTestId("phone-package-bar"));
      }
    }
  });

  test("tablet package bar (#2507): the room kept for it is its height", async ({ page }) => {
    const answers = { place: "home", cameras: { indoor: 2, outdoor: 2 } };
    for (const width of [768, 1023]) {
      await page.setViewportSize({ width, height: 1024 });
      for (const prefix of ["", "/bn"]) {
        for (const step of [1, 7]) {
          await page.goto(`${prefix}/package-builder/cctv?p=${p({ answers, picks: {}, step })}`);
          await expectRoomForBar(page, page.locator("[data-builder-tablet-bar]"));
        }
      }
    }
  });

  test("system step (#1337): analog and IP cards, the suggested tag stays put, hybrid from the note, EN and বাংলা", async ({
    page,
  }) => {
    const at = (prefix: string) =>
      `${prefix}/package-builder/cctv?p=${p({ answers: { place: "home", cameras: { indoor: 2, outdoor: 2 } }, picks: {}, step: 2 })}`;
    await page.goto(at(""));
    const step = page.getByTestId("system-step");
    const card = (sys: string) => step.locator(`[data-system="${sys}"]`);
    // The mock prices IP by default; the API suggests HD analog.
    await expect(card("ip").getByRole("button")).toHaveAttribute("aria-pressed", "true");
    await expect(card("analog").getByTestId("system-suggested")).toHaveText("Suggested for you");
    await expect(step.getByTestId("system-suggested")).toHaveCount(1);
    await expect(card("ip")).toContainText("One cable for video and power (PoE)");
    const total = page.locator("aside").getByTestId("package-total");
    const before = await total.innerText();
    // The whole card is the target (the button covers it): a click on the card chooses it.
    await card("analog").click({ position: { x: 40, y: 120 } });
    await expect(card("analog").getByRole("button")).toHaveAttribute("aria-pressed", "true");
    await expect(total).not.toHaveText(before);
    await card("ip").getByRole("button").click();
    await expect(card("analog").getByTestId("system-suggested")).toBeVisible();
    // Cameras of both kinds: the note's button picks a hybrid recorder.
    await step.getByRole("button", { name: "Choose both kinds" }).click();
    await expect(step.getByRole("button", { name: "Choose both kinds" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(card("ip").getByRole("button")).toHaveAttribute("aria-pressed", "false");
    await page.goto(at("/bn"));
    await expect(page.getByTestId("system-step")).toContainText("HD অ্যানালগ নাকি IP ক্যামেরা?");
    await expect(page.getByTestId("system-suggested")).toHaveText("আপনার জন্য সাজেস্টেড");
  });

  test("recorder step (#1338): spare channels, full on day one, the suggested size and why", async ({
    page,
  }) => {
    const at = (indoor: number, outdoor: number) =>
      `/package-builder/cctv?p=${p({ answers: { place: "home", cameras: { indoor, outdoor } }, picks: {}, step: 4 })}`;
    await page.goto(at(2, 2));
    const list = page.getByTestId("options-recorder");
    await expect(list).toHaveAttribute("aria-busy", "false");
    await expect(list.locator('[data-option="variant_31"]').getByTestId("spare-line")).toHaveText(
      "4 spare channels · add cameras later without a new recorder",
    );
    await expect(list.getByTestId("option-suggested")).toHaveCount(0);
    await expect(list.getByTestId("suggested-reason")).toHaveCount(0);
    // Eight cameras fill the 8-port recorder: it says so, and the API suggests the 16-port.
    await page.goto(at(4, 4));
    await expect(list).toHaveAttribute("aria-busy", "false");
    const eight = list.locator('[data-option="variant_31"]');
    await expect(eight.getByTestId("spare-line")).toHaveText(
      "Exactly 8 cameras · no room to add more",
    );
    await expect(eight.getByTestId("recorder-full")).toHaveText("Full on day one");
    await expect(
      list.locator('[data-option="variant_30"]').getByTestId("option-suggested"),
    ).toContainText("Recommended");
    await expect(list.getByTestId("suggested-reason")).toContainText(
      "Why upgrade? Adding camera 9 later to an 8-channel recorder",
    );
  });

  test("storage step (#1339): days 7–60, mode cards and the How we calculate box follow the API", async ({
    page,
  }) => {
    await page.goto(
      `/package-builder/cctv?p=${p({ answers: { place: "home", cameras: { indoor: 2, outdoor: 2 } }, picks: {}, step: 5 })}`,
    );
    for (const d of ["7 days", "15 days", "30 days", "60 days"])
      await expect(page.getByRole("button", { name: d, exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "90 days" })).toHaveCount(0);
    const calc = page.getByTestId("storage-calc");
    await expect(calc).toContainText("4 cameras × 2 MP H.265 (≈ 2 Mbps) ≈ 40 GB per day on 24/7");
    await expect(calc).toContainText("30 days 24/7 ≈ 1.2 TB → 1 TB is less than that");
    await page.getByRole("button", { name: "7 days", exact: true }).click();
    // The verdict is the engine's label for the disk in the package (review M2): "just enough".
    await expect(calc).toContainText("7 days 24/7 ≈ 0.3 TB → 1 TB is just enough");
    await page.getByRole("button", { name: /On motion only/ }).click();
    await expect(calc).toContainText("7 days on motion ≈ 0.1 TB");
    // The mock's recommended disk carries the engine's suggestion.
    await expect(
      page
        .getByTestId("options-disk")
        .locator('[data-option="variant_11"]')
        .getByTestId("option-suggested"),
    ).toBeVisible();
  });

  test("step 6 (#1341): parts as cards, rack and monitor only when asked, in the link and on Review", async ({
    page,
  }) => {
    const state = (extra: object = {}) =>
      p({
        answers: { place: "home", cameras: { indoor: 2, outdoor: 2 }, system: "analog", ...extra },
        picks: {},
        step: 6,
      });
    await page.goto(`/package-builder/cctv?p=${state()}`);
    // The engine's parts are cards with the "Auto-added" tag (P-02d).
    const cable = page.getByTestId("step-lines").locator('[data-role="cable"]');
    await expect(cable).toContainText("Auto-added");
    const addons = page.getByTestId("addons");
    await expect(addons.locator("[data-addon]")).toHaveCount(2);
    const rack = addons.locator('[data-addon="rack"]').getByRole("checkbox");
    await expect(rack).not.toBeChecked();
    const side = page.locator("aside").getByTestId("package-summary");
    const total = side.getByTestId("package-total");
    const before = await total.innerText();
    await rack.check();
    await expect(total).not.toHaveText(before);
    const asked = () => {
      const v = new URL(page.url()).searchParams.get("p") ?? "";
      const json = JSON.parse(Buffer.from(v, "base64url").toString() || "{}");
      return (json.answers?.addons ?? []) as string[];
    };
    await expect.poll(asked).toEqual(["rack"]);
    // In the link: a reload keeps it ticked.
    await page.reload();
    await expect(
      page.getByTestId("addons").locator('[data-addon="rack"]').getByRole("checkbox"),
    ).toBeChecked();
    // Review lists it under Cabling & power.
    await page.goto(
      `/package-builder/cctv?p=${p({ answers: { place: "home", cameras: { indoor: 2, outdoor: 2 }, system: "analog", addons: ["rack"] }, picks: {}, step: 7 })}`,
    );
    await expect(page.getByTestId("review").locator('[data-group="cabling"]')).toContainText(
      "Hikvision IPC2122",
    );
    // Unticked: gone again.
    await page.goto(`/package-builder/cctv?p=${state({ addons: ["rack"] })}`);
    await page.getByTestId("addons").locator('[data-addon="rack"]').getByRole("checkbox").uncheck();
    await expect(total).toHaveText(before);
  });

  test("no axe violations, EN and বাংলা", async ({ page }) => {
    // Every step in both languages (#572): step 1 is the bare builder page in PAGES.
    const steps = [2, 3, 4, 5, 6, 7].map(
      (step) =>
        `/package-builder/cctv?p=${p({ answers: { place: "office", cameras: { indoor: 6, outdoor: 4 } }, picks: {}, step })}`,
    );
    for (const path of [
      ...PAGES,
      ...PAGES.map((x) => `/bn${x}`),
      ...steps,
      ...steps.map((x) => `/bn${x}`),
    ]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.getByTestId("quote-note").first()).toBeVisible();
      // The step's choices load after the page: checked once they are in.
      await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
      expect([path, await axeViolations(page)]).toEqual([path, []]);
    }
  });
});
