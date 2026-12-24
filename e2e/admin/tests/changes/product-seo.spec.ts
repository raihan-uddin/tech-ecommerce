import { expect, test, type Locator, type Page } from "@playwright/test";
import { createProduct, ok, staffApi } from "../../api.ts";
import { staffState } from "../../staff.ts";

// Product SEO widget (issue 304), as the Owner: the field counter and the search result preview
// count characters as a reader sees them (an emoji or a Bangla conjunct is one), both follow one
// colour rule (fine to 60, a warning to the hard limit of 120, an error above it), and the
// preview's link line shows the shop's address when the installation has one. What the counter
// calls fine or a warning, the server saves.

test.use({ storageState: staffState("owner") });

const HARD_LIMIT = 120;

/** The field's own counter and the preview's title counter: text and tone of each. */
async function expectCounters(
  page: Page,
  field: string,
  preview: Locator,
  count: number,
  tone: "ok" | "warn" | "error",
) {
  const fieldCounter = page.getByTestId(`${field}_count`).locator("[data-tone]");
  await expect(fieldCounter).toHaveText(`${count}/60`);
  await expect(fieldCounter).toHaveAttribute("data-tone", tone);
  const previewCounter = preview.locator("[data-tone]").first();
  await expect(previewCounter).toHaveText(`Title ${count}/60`);
  await expect(previewCounter).toHaveAttribute("data-tone", tone);
  // The same tone is the same colour.
  const colour = (l: Locator) => l.evaluate((el) => getComputedStyle(el).color);
  expect(await colour(fieldCounter)).toBe(await colour(previewCounter));
}

test("counters, colours and preview for a normal, a too-long and a Bangla title", async ({
  page,
}) => {
  const owner = await staffApi("owner");
  const sku = `E2E-SEO-${Date.now()}`;
  const product = await createProduct(owner, { sku, manageInventory: false });
  try {
    const { product: created } = await ok<{ product: { handle: string } }>(
      await owner.get(`/admin/products/${product.id}?fields=handle`),
    );
    const { site_url } = await ok<{ site_url: string | null }>(
      await owner.get("/admin/home-banners/defaults"),
    );

    await page.goto(`/app/products/${product.id}`, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Search engines (SEO)" })).toBeVisible();
    const en = page.getByTestId("serp-preview-en");
    const bn = page.getByTestId("serp-preview-bn");
    const title = page.locator("#product_seo_title");
    // The widget's own Save (other widgets on the page have one too): it sits beside the previews.
    const save = en.locator("xpath=..").getByRole("button", { name: "Save", exact: true });

    // The link line: the shop's address and the path's parts, or the path alone without an address.
    const host = site_url ? new URL(site_url).host : null;
    await expect(en).toContainText(host ? `${host} › ${created.handle}` : `/${created.handle}`);
    await expect(bn).toContainText(
      host ? `${host} › bn › ${created.handle}` : `/bn/${created.handle}`,
    );

    // A normal title: fine, shown whole.
    await title.fill("Dahua 2MP camera");
    await expectCounters(page, "product_seo_title", en, 16, "ok");
    await expect(en).toContainText("Dahua 2MP camera");

    // An emoji is one character, a family (a joined sequence) too.
    await title.fill("Camera 📷 👨‍👩‍👧");
    await expectCounters(page, "product_seo_title", en, 10, "ok");

    // Longer than a search result shows: a warning on both, cut at a word in the preview.
    const long = "Dahua camera ".repeat(6).trim(); // 77 characters
    await title.fill(long);
    await expectCounters(page, "product_seo_title", en, 77, "warn");
    await expect(en).toContainText("Dahua camera Dahua camera Dahua camera Dahua camera Dahua…");
    await expect(save).toBeEnabled();

    // Above the hard limit: an error on both, and the save is held back.
    await title.fill("x".repeat(HARD_LIMIT + 1));
    await expectCounters(page, "product_seo_title", en, HARD_LIMIT + 1, "error");
    await expect(page.getByText(`Too long: use up to ${HARD_LIMIT} characters`)).toBeVisible();
    await expect(save).toBeDisabled();

    // Bangla: 15 characters (26 code points), fine; the Bangla preview shows it.
    await title.fill("Dahua 2MP camera");
    const titleBn = page.locator("#product_seo_title_bn");
    await titleBn.fill("আইপি ক্যামেরা ৪ মেগাপিক্সেল");
    await expectCounters(page, "product_seo_title_bn", bn, 15, "ok");
    await expect(bn).toContainText("আইপি ক্যামেরা ৪ মেগাপিক্সেল");

    // 70 Bangla characters are 280 code units: a warning, not an error, and the server agrees.
    const longBn = "ক্যা".repeat(70);
    await titleBn.fill(longBn);
    await expectCounters(page, "product_seo_title_bn", bn, 70, "warn");
    await expect(bn).toContainText(`${"ক্যা".repeat(59)}…`);
    await save.click();
    await expect(page.getByText("SEO saved").first()).toBeVisible();
    const { product: saved } = await ok<{ product: { metadata: Record<string, unknown> } }>(
      await owner.get(`/admin/products/${product.id}?fields=metadata`),
    );
    expect(saved.metadata).toMatchObject({ seo_title: "Dahua 2MP camera", seo_title_bn: longBn });

    // 120 conjuncts count as 120 characters but are more than 120 characters may store: the save
    // refuses them, so the counters are an error and say why (issue 1648).
    await titleBn.fill("ন্ত্র".repeat(HARD_LIMIT));
    await expectCounters(page, "product_seo_title_bn", bn, HARD_LIMIT, "error");
    await expect(page.getByTestId("product_seo_title_bn_count")).toContainText(
      "too much to save: shorten it",
    );
    await expect(save).toBeDisabled();
  } finally {
    await ok(await owner.delete(`/admin/products/${product.id}`));
  }
});
