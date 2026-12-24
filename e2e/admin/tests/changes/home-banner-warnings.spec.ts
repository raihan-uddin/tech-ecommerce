import { expect, test, type Page } from "@playwright/test";
import { ADMIN_URL, ok, staffApi } from "../../api.ts";
import { staffState } from "../../staff.ts";

// Home banners (issue 329), as the Owner: a photo over 200 KB and a text with no Bangla each get
// a warning on the banner, and neither stops the save. The banners the screen starts from and the
// photo's size are given by the test (the real size comes from a HEAD request the server makes to
// the photo); the last test asks the real route.

test.use({ storageState: staffState("owner") });

const PHOTO = "/brand/banners/e2e-hero.webp";
const SLIDE = {
  category: "e2e-cameras",
  tab: { en: "Cameras" },
  title: { en: "Cameras for every home" },
  cta: { en: "Shop now", bn: "কিনুন" },
  image: PHOTO,
};

async function openBanners(page: Page, banglaSite: boolean, bytes: number) {
  await page.route("**/admin/settings/home_banners", (route) =>
    route.request().method() === "GET" ? route.fulfill({ json: { value: null } }) : route.abort(),
  );
  await page.route("**/admin/home-banners/defaults", (route) =>
    route.fulfill({
      json: {
        heroSlides: [SLIDE],
        heroBanners: [],
        promoBanners: [],
        site_url: null,
        bangla_site: banglaSite,
      },
    }),
  );
  await page.route("**/admin/home-banners/image-size?*", (route) =>
    route.fulfill({ json: { bytes, warn_bytes: 204_800, heavy: bytes > 204_800 } }),
  );
  await page.goto("/app/home-banners", { waitUntil: "domcontentloaded" });
  await page
    .getByRole("region", { name: "Hero slides" })
    .getByRole("button", { name: "Edit these banners" })
    .click();
}

test("warns about a heavy photo and a text with no Bangla, and still lets staff save", async ({
  page,
}) => {
  await openBanners(page, true, 350_000);
  const heavy = page.getByTestId("heroSlides-0-image-heavy");
  await expect(heavy).toContainText("This photo is 342 KB. Over 200 KB");
  const noBangla = page.getByTestId("heroSlides-0-no-bangla");
  // The button has Bangla; the tab and the title do not.
  await expect(noBangla).toContainText("No Bangla text for: Tab, Title.");
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled();

  // In Bangla, like the rest of the screen.
  await page.getByRole("button", { name: "বাংলা", exact: true }).click();
  await expect(heavy).toContainText("এই ছবিটি 342 KB");
  await expect(noBangla).toContainText("বাংলা লেখা নেই: ট্যাব, শিরোনাম।");
  await page.getByRole("button", { name: "EN", exact: true }).click();

  // Writing the Bangla text clears its warning.
  await page.locator("#heroSlides-0-tab-bn").fill("ক্যামেরা");
  await expect(noBangla).toContainText("No Bangla text for: Title.");
  await page.locator("#heroSlides-0-title-bn").fill("প্রতিটি বাড়ির জন্য ক্যামেরা");
  await expect(noBangla).toHaveCount(0);
  await expect(heavy).toBeVisible();
});

test("no warning for a light photo, or for English-only text while the Bangla site is off", async ({
  page,
}) => {
  await openBanners(page, false, 150_000);
  await expect(page.locator("#heroSlides-0-title-en")).toHaveValue(SLIDE.title.en);
  await expect(page.getByTestId("heroSlides-0-image-heavy")).toHaveCount(0);
  await expect(page.getByTestId("heroSlides-0-no-bangla")).toHaveCount(0);
});

test("the size route answers for a banner photo and asks no other address", async () => {
  const owner = await staffApi("owner");
  const sizeOf = async (url: string) =>
    owner.get(`/admin/home-banners/image-size?url=${encodeURIComponent(url)}`);
  // No such file on this installation: the size is unknown, so there is no warning.
  const unknown = { bytes: null, warn_bytes: 204_800, heavy: false };
  expect(await ok(await sizeOf(PHOTO))).toEqual(unknown);
  // The backend answers its own /health with a body: an address it asked would have a size.
  expect(await ok(await sizeOf(`${ADMIN_URL}/health`))).toEqual(unknown);
  expect(await ok(await sizeOf("/health"))).toEqual(unknown);
  expect((await owner.get("/admin/home-banners/image-size")).status()).toBe(400);
  const { bangla_site } = await ok<{ bangla_site: unknown }>(
    await owner.get("/admin/home-banners/defaults"),
  );
  expect(typeof bangla_site).toBe("boolean");
});
