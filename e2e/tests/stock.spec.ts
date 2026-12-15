import { expect, test } from "@playwright/test";
import { axeViolations } from "./helpers.ts";

// Stock states UI (#184-#187) on the mock Store API (E2E_MOCK=1). /dahua-ipc2100-2mp is out of
// stock (i=0) with a card price; the mock's demand routes fail for names/emails starting "fail".
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const OOS = "/dahua-ipc2100-2mp";

test("out of stock: panel, no discount signals, similar in stock only, no Add to cart", async ({
  page,
}) => {
  await page.goto(OOS);
  const main = page.locator("main");
  await expect(main.getByText("Out of stock right now")).toBeVisible();
  await expect(main.getByRole("button", { name: "Add to Cart", exact: true })).toHaveCount(0);
  // No former price or discount badge for the out-of-stock product itself.
  await expect(main.locator("section").first().locator("s")).toHaveCount(0);
  const similar = page.getByRole("region", { name: "Similar & in stock now" });
  await expect(similar.getByRole("listitem")).toHaveCount(3);
  await expect(similar.getByRole("button", { name: /^Add to cart: / }).first()).toBeVisible();
  // Nothing widens the page past the viewport (phones zoom out instead, so compare to the
  // configured width, not innerWidth).
  const width = page.viewportSize()!.width;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    width,
  );
});

// Issue 899 (S-02 235:10507, 235:10526, 235:9629).
test("out of stock box, price boxes and similar rows match S-02", async ({ page, isMobile }) => {
  await page.goto(OOS);
  const main = page.locator("main");
  const css = (l: import("@playwright/test").Locator, prop: string) =>
    l.evaluate((e, name) => getComputedStyle(e).getPropertyValue(name), prop);
  const size = async (l: import("@playwright/test").Locator) => {
    const b = (await l.boundingBox())!;
    return [Math.round(b.width), Math.round(b.height)];
  };
  const title = main.getByText("Out of stock right now");
  const box = title.locator("xpath=ancestor::div[contains(@class,'border')][1]");
  expect(await css(box, "border-radius")).toBe("14px");
  expect([await css(title, "font-size"), await css(title, "font-weight")]).toEqual(["18px", "700"]);
  expect(await css(title, "line-height")).toBe("25px");
  expect(await size(box.locator("span.rounded-full"))).toEqual([44, 44]);
  expect(await size(box.locator("span.rounded-full svg"))).toEqual([22, 22]);
  const notify = box.getByRole("button", { name: "Notify me when available" });
  expect(await css(notify, "border-radius")).toBe("10px");
  expect(await css(notify, "padding")).toBe("13px 20px");
  expect([await css(notify, "font-size"), await css(notify, "font-weight")]).toEqual([
    "15px",
    "600",
  ]);
  expect(await size(notify.locator("svg"))).toEqual([17, 17]);
  expect((await size(notify))[1]).toBe(47);

  const similar = page.getByRole("region", { name: "Similar & in stock now" });
  expect(await css(similar.getByRole("heading"), "line-height")).toBe("22px");
  const rows = similar.getByRole("listitem");
  // The green line names only what both products share: every mock camera has a 2.8 mm lens,
  // and the third one is 2MP like this product.
  await expect(rows.nth(0).locator("a + span")).toHaveText("Same 2.8 mm");
  await expect(rows.nth(2).locator("a + span")).toHaveText("Same 2MP · 2.8 mm");
  expect(await css(rows.nth(0).locator("a + span"), "font-size")).toBe("12px");
  const add = rows.nth(0).getByRole("button");
  await expect(add.getByText("Add", { exact: true })).toBeVisible();
  expect(await size(add)).toEqual([66, 44]);

  if (!isMobile) {
    // The price boxes keep their colours when out of stock (235:9629); only the former price
    // is left out.
    const prices = main.locator("dl > div").filter({ visible: true });
    const inStock = await page.context().newPage();
    await inStock.goto("/uniview-ipc2106-2mp");
    const reference = inStock.locator("main dl > div").filter({ visible: true });
    for (const i of [0, 1]) {
      expect(await css(prices.nth(i).locator("dd").first(), "color")).toBe(
        await css(reference.nth(i).locator("dd").first(), "color"),
      );
    }
    await inStock.close();
  }
});

// Issue 899 (S-07 252:16424).
test("tablet out of stock follows S-07: box beside the photo, three cards, bar", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "tablet frame, run in the desktop project");
  await page.setViewportSize({ width: 834, height: 1194 });
  await page.goto(OOS);
  const main = page.locator("main");
  const rect = async (l: import("@playwright/test").Locator) => (await l.boundingBox())!;
  const stage = await rect(main.getByRole("button", { name: /Click to zoom/ }));
  const title = main.getByText("Out of stock right now");
  const box = await rect(title.locator("xpath=ancestor::div[contains(@class,'border')][1]"));
  // In the right column, ending above the photo's bottom edge; the title alone.
  expect(box.x - (stage.x + stage.width)).toBe(20);
  expect(box.y + box.height).toBeLessThanOrEqual(stage.y + stage.height);
  await expect(main.getByText("Get an email the moment it's back")).toBeHidden();
  await expect(
    main.getByRole("button", { name: "Request this product", exact: true }),
  ).toBeVisible();

  // Similar: a full-width card under the two columns, the products as three cards in a row.
  const similar = page.getByRole("region", { name: "Similar & in stock now" });
  const card = await rect(similar);
  expect(card.x).toBe(stage.x);
  expect(card.y).toBeGreaterThan(stage.y + stage.height);
  const cards = similar.getByRole("listitem");
  const [a, b, c] = [await rect(cards.nth(0)), await rect(cards.nth(1)), await rect(cards.nth(2))];
  expect([b.y, c.y]).toEqual([a.y, a.y]);
  expect(Math.round(b.x - (a.x + a.width))).toBe(12);
  expect(Math.round(a.width)).toBe(Math.round(c.width));
  const add = cards.nth(0).getByRole("button");
  await expect(add.getByText("Add to cart", { exact: true })).toBeVisible();
  expect((await rect(add)).height).toBe(44);
  // Key features come after the similar card.
  const features = await rect(
    main.getByRole("heading", { name: "Key Features" }).filter({ visible: true }),
  );
  expect(features.y).toBeGreaterThan(card.y + card.height);

  // The bar: stock state and price, then Request and Notify me; it opens the same forms.
  const bar = page.locator("div.fixed").filter({ hasText: "Out of stock" });
  await expect(bar).toBeVisible();
  await expect(bar.getByText("৳1,500")).toBeVisible();
  const [request, notify] = [
    await rect(bar.getByRole("button", { name: "Request" })),
    await rect(bar.getByRole("button", { name: "Notify me" })),
  ];
  expect(request.x).toBeLessThan(notify.x);
  expect((await rect(bar)).y + (await rect(bar)).height).toBe(1194);
  await bar.getByRole("button", { name: "Notify me" }).click();
  await expect(page.getByRole("form", { name: "Get an email when it's back" })).toBeVisible();
  await bar.getByRole("button", { name: "Request" }).click();
  await expect(page.getByRole("dialog", { name: "Request this product" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(bar.getByRole("button", { name: "Request" })).toBeFocused();
});

test("tablet out of stock: the cookie banner sits above the bar", async ({
  browser,
  baseURL,
  isMobile,
}) => {
  test.skip(isMobile, "tablet frame, run in the desktop project");
  // No stored cookie choice: the banner shows.
  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    viewport: { width: 834, height: 1194 },
  });
  const page = await context.newPage();
  await page.goto(`${baseURL}${OOS}`);
  const bar = (await page.locator("[data-sticky-oos]").boundingBox())!;
  const banner = (await page.locator("[data-consent-banner]").boundingBox())!;
  // The bar is 86 high (1 + 12 + 49 + 24) and the banner ends exactly where it starts.
  expect(bar.height).toBe(86);
  expect(banner.y + banner.height).toBeLessThanOrEqual(bar.y);
  await context.close();
});

test("notify me: validation, then success", async ({ page }) => {
  await page.goto(OOS);
  const main = page.locator("main");
  await main.getByRole("button", { name: "Notify me when available" }).click();
  const form = page.getByRole("form", { name: "Get an email when it's back" });
  await expect(form.getByLabel("Email")).toBeFocused();
  await form.getByLabel("Email").fill("nope");
  await form.getByLabel("Mobile number (optional)").fill("0171234");
  await form.getByRole("button", { name: "Notify me" }).click();
  await expect(form.getByText("Enter a valid email address")).toBeVisible();
  await expect(form.getByText("Enter a valid mobile number (01XXXXXXXXX)")).toBeVisible();
  await form.getByLabel("Email").fill("shopper@example.com");
  await form.getByLabel("Mobile number (optional)").fill("");
  await form.getByRole("button", { name: "Notify me" }).click();
  await expect(main.getByText("We'll email you when it's back.")).toBeVisible();
  await expect(page.getByTestId("toast").first()).toContainText("We'll email you when it's back.");
});

test("notify me: backend failure is shown, not swallowed", async ({ page }) => {
  await page.goto(OOS);
  await page.getByRole("button", { name: "Notify me when available" }).click();
  const form = page.getByRole("form", { name: "Get an email when it's back" });
  await form.getByLabel("Email").fill("fail@example.com");
  await form.getByRole("button", { name: "Notify me" }).click();
  await expect(
    form.getByText("Could not send right now. Please try again or call us."),
  ).toBeVisible();
});

test("request this product: modal, validation, sent, Esc", async ({ page }) => {
  await page.goto(OOS);
  await page
    .locator("main")
    .getByRole("button", { name: /^Request this product/ })
    .first()
    .click();
  const dialog = page.getByRole("dialog", { name: "Request this product" });
  await expect(dialog.getByText(/Out of stock · last price ৳/)).toBeVisible();
  await dialog.getByLabel("Quantity").fill("0");
  await dialog.getByRole("textbox", { name: "Mobile number", exact: true }).fill("0171234");
  await dialog.getByRole("button", { name: "Send request" }).click();
  await expect(dialog.getByText("Enter at least 1")).toBeVisible();
  await expect(dialog.getByText("Enter a valid mobile number (01XXXXXXXXX)")).toBeVisible();
  await expect(dialog.getByText("This field is required")).toBeVisible();
  await dialog.getByLabel("Quantity").fill("10");
  await dialog.getByLabel("Your name").fill("Rahim Uddin");
  await dialog.getByRole("textbox", { name: "Mobile number", exact: true }).fill("01712345678");
  // With "also email me", the action sends a second (alert) body: both must pass the strict mock.
  await dialog.getByLabel("Email", { exact: true }).fill("rahim@example.com");
  await dialog.getByLabel("Also email me when it's back in stock").check();
  await dialog.getByRole("button", { name: "Send request" }).click();
  await expect(dialog.getByText("Request received")).toBeVisible();
  // The shopper's own number is repeated back to them.
  await expect(
    dialog.getByRole("status").getByText("We'll call 01712345678 to confirm the price and date."),
  ).toBeVisible();
  // The backend returns no request number (no enumeration), so none is shown.
  await expect(dialog.getByText(/Request no\./)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

// Issue 900 (S-03 235:10553).
test("request modal follows S-03: 560 wide and centred, two columns of 44 px fields", async ({
  page,
  isMobile,
}) => {
  await page.goto(OOS);
  const opener = page
    .locator("main")
    .getByRole("button", { name: /^Request this product/ })
    .first();
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Request this product" });
  const rect = async (l: import("@playwright/test").Locator) => (await l.boundingBox())!;
  const css = (l: import("@playwright/test").Locator, prop: string) =>
    l.evaluate((e, name) => getComputedStyle(e).getPropertyValue(name), prop);
  // The first field has the focus, not the close button; the result region is there from the start.
  await expect(dialog.getByLabel("Quantity")).toBeFocused();
  await expect(dialog.getByRole("status")).toHaveCount(1);
  // The product row: a 52 px photo and the status line with its dot.
  const photo = await rect(dialog.locator("form img").first());
  expect([photo.width, photo.height]).toEqual([50, 50]);
  await expect(dialog.getByText("● Out of stock · last price ৳1,500")).toBeVisible();
  // Required fields are marked for the eye and for assistive tech; optional ones say so inside.
  for (const name of ["Quantity", "Your name", "Mobile number"]) {
    // By accessible name: the visible "*" is aria-hidden, so the name is exactly the label.
    const field = dialog.getByRole(name === "Quantity" ? "spinbutton" : "textbox", {
      name,
      exact: true,
    });
    await expect(field).toHaveAttribute("required", "");
    await expect(field).toHaveAccessibleName(name);
    const label = dialog.locator(`label[for="${await field.getAttribute("id")}"]`);
    await expect(label.locator('span[aria-hidden="true"]')).toHaveText("*");
  }
  await expect(dialog.getByLabel("Email", { exact: true })).toHaveAttribute(
    "placeholder",
    "Optional",
  );
  await expect(dialog.getByLabel("Company")).toHaveAttribute(
    "placeholder",
    "Optional, for a quotation",
  );
  const label = dialog.locator("label").first();
  expect([await css(label, "font-size"), await css(label, "font-weight")]).toEqual(["13px", "600"]);
  expect((await rect(label)).height).toBe(18);
  const title = dialog.getByRole("heading", { name: "Request this product" });
  expect([await css(title, "font-size"), await css(title, "font-weight")]).toEqual(["22px", "800"]);
  if (!isMobile) {
    const box = await rect(dialog);
    const view = page.viewportSize()!;
    expect(box.width).toBe(560);
    expect(await css(dialog, "padding")).toBe("28px");
    expect(await css(dialog, "border-radius")).toBe("20px");
    expect(Math.abs(box.y - (view.height - box.y - box.height))).toBeLessThanOrEqual(1);
    const [quantity, needed, name] = [
      await rect(dialog.getByLabel("Quantity").locator("..")),
      await rect(dialog.getByLabel("Needed by").locator("..")),
      await rect(dialog.getByLabel("Your name").locator("..")),
    ];
    expect([quantity.width, quantity.height]).toEqual([246, 44]);
    expect([needed.y, needed.x - (quantity.x + quantity.width)]).toEqual([quantity.y, 12]);
    expect(name.x).toBe(quantity.x);
    expect((await rect(dialog.getByLabel("Note").locator(".."))).width).toBe(504);
  }
  // Esc closes and the focus goes back to the button that opened the form.
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test("bn: out-of-stock panel in Bangla, notify me sends locale bn", async ({ page }) => {
  await page.goto(`/bn${OOS}`);
  const main = page.locator("main");
  await expect(main.getByText("এই মুহূর্তে স্টকে নেই")).toBeVisible();
  await main.getByRole("button", { name: "স্টকে এলে জানান" }).first().click();
  await expect(main.locator('input[name="locale"]')).toHaveValue("bn");
  await main.getByRole("textbox", { name: "ইমেইল", exact: true }).fill("shopper@example.com");
  await main.getByRole("button", { name: "জানান", exact: true }).click();
  await expect(main.getByText("স্টকে এলে আমরা আপনাকে ইমেইল করব।")).toBeVisible();
});

// Issue 989: the form is removed on send, so focus must move to Keep shopping.
const sentFocus = [
  {
    path: OOS,
    open: /^Request this product/,
    dialog: "Request this product",
    nameLabel: "Your name",
    name: "Rahim Uddin",
    phone: "Mobile number",
    send: "Send request",
    keep: "Keep shopping",
  },
  {
    path: `/bn${OOS}`,
    open: /^পণ্যটির জন্য অনুরোধ করুন/,
    dialog: "পণ্যটির জন্য অনুরোধ করুন",
    nameLabel: "আপনার নাম",
    name: "রহিম উদ্দিন",
    phone: "মোবাইল নম্বর",
    send: "অনুরোধ পাঠান",
    keep: "কেনাকাটা চালিয়ে যান",
  },
];
for (const l of sentFocus) {
  test(`request this product: focus moves to Keep shopping after send (${l.path})`, async ({
    page,
  }) => {
    await page.goto(l.path);
    await page.locator("main").getByRole("button", { name: l.open }).first().click();
    const dialog = page.getByRole("dialog", { name: l.dialog });
    await dialog.getByLabel(l.nameLabel).fill(l.name);
    await dialog.getByRole("textbox", { name: l.phone, exact: true }).fill("01712345678");
    await dialog.getByRole("button", { name: l.send }).click();
    await expect(dialog.getByRole("button", { name: l.keep })).toBeFocused();
  });
}

// Issue 1276: the similar cards' Add buttons show "Add" / "Add to cart" and are named
// "Add to cart: <title>" (label in name), like the Related Products cards.
test("out of stock at 834: no axe violations, similar Add buttons keep the visible words", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "one run at 834 is enough");
  await page.setViewportSize({ width: 834, height: 1194 });
  await page.goto(OOS);
  const similar = page.getByRole("region", { name: "Similar & in stock now" });
  await expect(similar.getByRole("button", { name: /^Add to cart: ./ })).toHaveCount(3);
  expect(await axeViolations(page)).toEqual([]);
});
