import { expect, test, type Page } from "@playwright/test";

// Sold by the metre or as one piece, per variant (issue 840), on the mock Store API.
// fixtures.ts, i = 37 "Hikvision CAT6-305 Cable", option "Sold as":
//   variant_37   Per metre   ৳60 per metre, from 5 m in steps of 5 m
//   variant_37b  305 m coil  ৳16,500 for the coil, one piece
// i = 36 "Uniview CAT6 Cable" is a cable the import marked per metre: from 1 m, as before.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const PATH = "/hikvision-cat6-305";
const IMPORTED = "/uniview-cat6";

const soldAs = (page: Page) => page.getByRole("radiogroup", { name: "Sold as" });
/** The chip is the radio's label: the radio itself is visually hidden. */
const choose = (page: Page, value: string) =>
  soldAs(page).locator("label").filter({ hasText: value }).click();
/** The buy box and the phone price card both hold the price; one of them is on screen. */
const top = (page: Page) => page.locator("main > section").first();
/** Exact, so the unit "per metre" is not the chip "Per metre". */
const visible = (page: Page, text: string) =>
  top(page).getByText(text, { exact: true }).locator("visible=true").first();
const addToCart = (page: Page, isMobile: boolean, name = "Add to Cart") => {
  const add = page.getByRole("button", { name, exact: true });
  return (isMobile ? add.last() : add.first()).click();
};

test("a cable with both variants: per metre first, the coil is one piece", async ({
  page,
  isMobile,
}) => {
  await page.goto(PATH);
  // The first variant: by the metre, with its rule and the one-piece promise.
  await expect(soldAs(page).getByRole("radio", { name: "Per metre" })).toBeChecked();
  await expect(visible(page, "৳60")).toBeVisible();
  await expect(visible(page, "per metre")).toBeVisible();
  const note = page.getByTestId("metre-note").locator("visible=true").first();
  await expect(note).toContainText("Minimum 5 m, then in steps of 5 m.");
  await expect(note).toContainText("shipped as one continuous piece");
  await expect(page.locator("input[name=variant_id]").first()).toHaveValue("variant_37");
  // The form's quantity starts at the minimum at every width (phones add it from the bar).
  await expect(page.locator("form input[name=quantity]").first()).toHaveValue("5");

  await choose(page, "305 m coil");
  await expect(soldAs(page).getByRole("radio", { name: "305 m coil" })).toBeChecked();
  await expect(visible(page, "৳16,500")).toBeVisible();
  await expect(
    top(page).getByText("per metre", { exact: true }).locator("visible=true"),
  ).toHaveCount(0);
  await expect(page.getByTestId("metre-note").locator("visible=true")).toHaveCount(0);
  await expect(page.locator("input[name=variant_id]").first()).toHaveValue("variant_37b");
  await expect(page.locator("form input[name=quantity]").first()).toHaveValue("1");
  if (!isMobile) {
    // A plain quantity: pieces, one at a time.
    const pieces = page.getByRole("spinbutton", { name: "Quantity", exact: true });
    await expect(pieces).toHaveAttribute("aria-valuenow", "1");
    await page.getByRole("button", { name: "Increase quantity" }).first().click();
    await expect(pieces).toHaveAttribute("aria-valuenow", "2");
  }

  // And back: the metre rule returns with the variant.
  await choose(page, "Per metre");
  await expect(visible(page, "per metre")).toBeVisible();
  await expect(page.locator("form input[name=quantity]").first()).toHaveValue("5");
});

test("the metre stepper starts at the minimum and moves by the step", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "phones have no inline quantity (TM-03): the cart changes it");
  await page.goto(PATH);
  const metres = page.getByRole("spinbutton", { name: "Quantity in metres" });
  await expect(metres).toHaveAttribute("aria-valuenow", "5");
  await expect(metres).toHaveAttribute("aria-valuemin", "5");
  const less = page.getByRole("button", { name: "Decrease quantity" }).first();
  const more = page.getByRole("button", { name: "Increase quantity" }).first();
  await expect(less).toBeDisabled();
  await more.click();
  await expect(metres).toHaveAttribute("aria-valuenow", "10");
  await metres.focus();
  await page.keyboard.press("ArrowDown");
  await expect(metres).toHaveAttribute("aria-valuenow", "5");
  await page.keyboard.press("ArrowUp");
  await expect(metres).toHaveAttribute("aria-valuenow", "10");
  await expect(page.locator("form input[name=quantity]").first()).toHaveValue("10");
});

for (const [prefix, add, unit] of [
  ["", "Add to Cart", "m"],
  ["/bn", "কার্টে যোগ করুন", "মি."],
] as const) {
  test(`${prefix || "/en"}: the cart shows metres, and its stepper keeps the rule`, async ({
    page,
    isMobile,
  }) => {
    await page.goto(prefix + PATH);
    await addToCart(page, isMobile, add);
    // The drawer: the per-metre line, 5 m of it, at 5 x ৳60.
    const drawer = page.getByRole("dialog");
    await expect(drawer).toContainText("Per metre");
    await expect(drawer.getByTestId("line-unit")).toHaveText(unit);
    await expect(drawer.getByRole("spinbutton")).toHaveAttribute("aria-valuenow", "5");
    await expect(drawer).toContainText("৳300");

    await page.goto(`${prefix}/cart`);
    const line = page.getByRole("spinbutton").first();
    await expect(line).toHaveAttribute("aria-valuenow", "5");
    await expect(line).toHaveAttribute("aria-valuemin", "5");
    await expect(page.getByTestId("line-unit").first()).toHaveText(unit);
    // One press is one step: 10 m, ৳600. It cannot go under the minimum.
    await page
      .getByRole("button", { name: /Increase|বাড়ান/ })
      .first()
      .click();
    await expect(page.getByRole("spinbutton").first()).toHaveAttribute("aria-valuenow", "10");
    await expect(page.locator("main")).toContainText("৳600");
    await page
      .getByRole("button", { name: /Decrease|কমান/ })
      .first()
      .click();
    await expect(page.getByRole("spinbutton").first()).toHaveAttribute("aria-valuenow", "5");
    await expect(page.getByRole("button", { name: /Decrease|কমান/ }).first()).toBeDisabled();
  });
}

test("the coil goes in the cart as pieces, next to the metres", async ({ page, isMobile }) => {
  await page.goto(PATH);
  await addToCart(page, isMobile);
  await expect(page.getByRole("dialog")).toContainText("Per metre");
  await page.goto(PATH);
  await choose(page, "305 m coil");
  await expect(page.locator("input[name=variant_id]").first()).toHaveValue("variant_37b");
  await addToCart(page, isMobile);
  const drawer = page.getByRole("dialog");
  await expect(drawer).toContainText("305 m coil");
  await expect(drawer).toContainText("৳16,500");
  // Two lines; only the per-metre one carries the unit.
  await expect(drawer.getByRole("spinbutton")).toHaveCount(2);
  await expect(drawer.getByTestId("line-unit")).toHaveCount(1);

  await page.goto("/checkout");
  const badges = page.getByTestId("summary-quantity");
  await expect(badges.filter({ hasText: "5 m" })).toHaveCount(1);
  await expect(badges.filter({ hasText: "×1" })).toHaveCount(1);
});

test("a cable the import marked per metre still sells from 1 m", async ({ page, isMobile }) => {
  await page.goto(IMPORTED);
  await expect(visible(page, "per metre")).toBeVisible();
  // No minimum to state; the one-piece line is there.
  const note = page.getByTestId("metre-note").locator("visible=true").first();
  await expect(note).toContainText("shipped as one continuous piece");
  await expect(note).not.toContainText("Minimum");
  await expect(page.locator("form input[name=quantity]").first()).toHaveValue("1");
  await addToCart(page, isMobile);
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByRole("spinbutton")).toHaveAttribute("aria-valuenow", "1");
  await expect(drawer.getByTestId("line-unit")).toHaveText("m");
});

test("listing: the card shows the per-metre price and sends shoppers to choose", async ({
  page,
}) => {
  await page.goto("/search?q=hikvision+cat6");
  const card = page.getByRole("article").filter({ hasText: "Hikvision CAT6-305 Cable" });
  await expect(card).toContainText("৳60");
  await expect(card.getByText("per metre")).toBeVisible();
  // Two variants: no one-tap Add, the choice is made on the product page.
  await expect(card.getByRole("link", { name: /^Choose Options/ })).toBeVisible();
});
