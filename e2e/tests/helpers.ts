import type { Page } from "@playwright/test";

// Shared steps for the cart and checkout journeys (mock Store API).

/** Add from the product page: phones use the sticky bar, desktop the buy box. */
export async function addFromProductPage(
  page: Page,
  path: string,
  isMobile: boolean,
  label = "Add to cart",
) {
  await page.goto(path);
  const buttons = page.getByRole("button", { name: label, exact: true });
  await (isMobile ? buttons.last() : buttons.first()).click();
  // The drawer opens once the server action has added the line.
  const drawer = page.getByRole("dialog");
  await drawer.waitFor();
  return drawer;
}
