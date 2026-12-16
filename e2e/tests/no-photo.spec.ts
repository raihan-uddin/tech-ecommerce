import { expect, test, type Locator } from "@playwright/test";
import { addFromProductPage } from "./helpers.ts";

// Issue 1310: a product without a photo shows the shared placeholder (a decorative camera on the
// theme's page surface) in the photo's own box, in every list, never an empty square. Mock Store
// API (E2E_MOCK=1): every fifth product has no thumbnail (i = 3, 8, 13, …), e.g. i = 13
// "EZVIZ IPC2113-3MP", low stock but sellable.
test.skip(!process.env.E2E_BASE_URL || !process.env.E2E_MOCK, "needs E2E_BASE_URL and E2E_MOCK=1");

const NO_PHOTO = "/ezviz-ipc2113-3mp";
/** Its similar side list (desktop) has i = 10, 11, 13, 14: one without a photo. */
const SIDE_PAGE = "/uniview-ipc2101-3mp";

/** The placeholder: a decorative camera, no image. */
async function expectPlaceholder(box: Locator) {
  const placeholder = box.getByTestId("no-photo");
  await expect(placeholder).toBeVisible();
  await expect(placeholder.locator('svg[data-icon="camera"]')).toHaveAttribute(
    "aria-hidden",
    "true",
  );
  await expect(box.locator("img")).toHaveCount(0);
}

for (const prefix of ["", "/bn"]) {
  test(`listing cards${prefix ? " (/bn)" : ""}: the placeholder fills the same box as a photo`, async ({
    page,
  }) => {
    await page.goto(`${prefix}/cctv-camera/ip-camera`);
    const cards = page.locator("main article");
    const without = cards.filter({ has: page.getByTestId("no-photo") });
    const withPhoto = cards.filter({ has: page.locator("img") });
    await expect(without.first()).toBeVisible();
    await expectPlaceholder(without.first());
    // No layout shift: the photo box is the same size with or without a photo.
    const photoBox = (card: Locator) => card.locator(".aspect-square").first().boundingBox();
    const [a, b] = await Promise.all([photoBox(without.first()), photoBox(withPhoto.first())]);
    expect(a && b && [Math.round(a.width), Math.round(a.height)]).toEqual(
      b && [Math.round(b.width), Math.round(b.height)],
    );
  });
}

test("product page: the similar lists show the placeholder, never an empty square", async ({
  page,
  isMobile,
}) => {
  await page.goto(SIDE_PAGE);
  if (isMobile) {
    // Phones: the row of small cards under the page.
    const row = page.getByTestId("similar-row");
    await row.scrollIntoViewIfNeeded();
    await expectPlaceholder(
      row
        .locator("li")
        .filter({ has: page.getByTestId("no-photo") })
        .first(),
    );
    return;
  }
  const side = page.getByTestId("similar-side");
  const rows = side.getByRole("link");
  await expect(rows).toHaveCount(4);
  const without = side.getByRole("link").filter({ has: page.getByTestId("no-photo") });
  await expect(without).toHaveCount(1);
  await expect(without).toHaveAttribute("href", NO_PHOTO);
  await expectPlaceholder(without);
  // Every other row has its photo: no row is left without either.
  await expect(side.getByRole("link").filter({ has: page.locator("img") })).toHaveCount(3);
  // The same 48 px box as a photo.
  const box = await without.getByTestId("no-photo").boundingBox();
  expect(box && [Math.round(box.width), Math.round(box.height)]).toEqual([48, 48]);
});

test("cart drawer and cart page: a product without a photo shows the placeholder", async ({
  page,
  isMobile,
}) => {
  const drawer = await addFromProductPage(page, NO_PHOTO, isMobile);
  await expect(drawer.getByText("EZVIZ IPC2113-3MP IP Camera")).toBeVisible();
  await expectPlaceholder(drawer.locator("li").filter({ hasText: "EZVIZ IPC2113-3MP" }).first());
  await drawer.getByRole("link", { name: "View Cart" }).click();
  await expectPlaceholder(page.getByTestId("cart-line").first());
});
