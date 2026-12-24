import { expect, test, type Page } from "@playwright/test";
import { createProduct, ok, staffApi } from "../../api.ts";
import { openScreen, staffState } from "../../staff.ts";

// Product notes widget and the products overview (issue 303), as the Writer: the Bangla name and
// description and the "whose text" mark are saved; the warranty terms are not the Writer's to
// change (a Manager's are); the overview's "Distributor's copy" filter and count follow the mark.
// Labels are checked in English and Bangla.

test.use({ storageState: staffState("writer") });

const NAME_BN = "আইপি ক্যামেরা ৪ মেগাপিক্সেল"; // 15 characters, 26 code units
const NOTES = "Our notes on this product";

/** The notes widget: its own section of the product page (other widgets have a Save too). */
const notes = (page: Page, heading = NOTES) =>
  page
    .getByRole("heading", { name: heading })
    .locator("xpath=ancestor::div[contains(@class,'divide-y')][1]");

test("a Writer saves the Bangla text and the content mark; the overview filter follows", async ({
  page,
  browser,
}) => {
  const owner = await staffApi("owner");
  const sku = `E2E-NOTES-${Date.now()}`;
  const product = await createProduct(owner, { sku, manageInventory: false });
  await ok(
    await owner.post(`/admin/products/${product.id}`, {
      data: { description: "The distributor's description." },
    }),
  );
  const metadata = async () =>
    (
      await ok<{ product: { metadata: Record<string, unknown> | null } }>(
        await owner.get(`/admin/products/${product.id}?fields=metadata`),
      )
    ).product.metadata ?? {};
  const overview = async (tab: string) =>
    ok<{ products: { id: string; content_status: string }[]; counts: Record<string, number> }>(
      await owner.get(`/admin/products-overview?tab=${tab}&q=${sku}`),
    );

  // Nobody marked it: distributor's copy.
  expect((await overview("distributor_copy")).products).toEqual([
    expect.objectContaining({ id: product.id, content_status: "distributor_copy" }),
  ]);

  await page.goto(`/app/products/${product.id}`, { waitUntil: "domcontentloaded" });
  const widget = notes(page);
  await expect(widget).toBeVisible();
  const status = widget.locator("#product_content_status");
  await expect(status).toContainText("Not marked (counts as distributor's copy)");
  await expect(widget.getByLabel("Product name in Bangla")).toBeEditable();
  await expect(widget.getByLabel("Description in Bangla")).toBeEditable();
  // The warranty terms need `catalogue.edit`: a Writer reads them only.
  await expect(widget.getByLabel("Warranty terms (English)")).toBeDisabled();
  await expect(widget.getByLabel("Warranty terms (Bangla)")).toBeDisabled();

  // The counter counts Bangla characters as a reader sees them.
  await widget.getByLabel("Product name in Bangla").fill(NAME_BN);
  await expect(page.getByTestId("product_content_title_bn_count")).toHaveText("15/200");
  // HTML is refused before it is sent.
  const description = widget.getByLabel("Description in Bangla");
  await description.fill("<script>alert(1)</script>");
  await expect(widget.getByText("Plain text only: remove the HTML tags")).toBeVisible();
  const save = widget.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeDisabled();
  await description.fill("রাতে পরিষ্কার ছবি দেয়।\nসহজ সেটআপ।");

  await status.click();
  await page.getByRole("option", { name: "Our own text" }).click();
  await save.click();
  await expect(page.getByText("Product notes saved").first()).toBeVisible();
  expect(await metadata()).toMatchObject({
    title_bn: NAME_BN,
    description_bn: "রাতে পরিষ্কার ছবি দেয়।\nসহজ সেটআপ।",
    content_status: "unique",
  });

  // The server refuses what the widget does not offer a Writer.
  const writer = await staffApi("writer");
  const path = `/admin/products/${product.id}/content`;
  expect((await writer.post(path, { data: { warranty_text: "Lifetime" } })).status()).toBe(403);
  expect((await metadata()).warranty_text).toBeUndefined();

  // The overview: out of "Distributor's copy", in "Our own text", with its badge.
  await openScreen(page, "/products-overview");
  await page.getByPlaceholder("Search name, handle or SKU").fill(sku);
  const row = page.getByRole("row").filter({ hasText: product.title });
  await expect(row).toContainText("✓ Our own text");
  await page.getByRole("tab", { name: /^Distributor's copy \(0\)/ }).click();
  await expect(page.getByText("No products match.")).toBeVisible();
  await page.getByRole("tab", { name: /^Our own text \(1\)/ }).click();
  await expect(row).toBeVisible();

  // Marked as the distributor's copy again: the filter lists it, with the warning badge.
  await ok(await writer.post(path, { data: { content_status: "distributor_copy" } }));
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByPlaceholder("Search name, handle or SKU").fill(sku);
  await page.getByRole("tab", { name: /^Distributor's copy \(1\)/ }).click();
  await expect(row).toContainText("⚠ Distributor's copy");
  expect((await overview("distributor_copy")).counts).toMatchObject({
    distributor_copy: 1,
    unique_content: 0,
  });

  // বাংলা: the tabs, the badge and the widget's labels.
  await page.getByRole("button", { name: "বাংলা", exact: true }).click();
  await expect(page.getByRole("tab", { name: /^ডিস্ট্রিবিউটরের লেখা \(1\)/ })).toBeVisible();
  await expect(page.getByRole("tab", { name: /^নিজস্ব লেখা \(0\)/ })).toBeVisible();
  await expect(row).toContainText("⚠ ডিস্ট্রিবিউটরের লেখা");
  await page.goto(`/app/products/${product.id}`, { waitUntil: "domcontentloaded" });
  const bangla = notes(page, "এই পণ্য নিয়ে আমাদের নোট");
  await expect(bangla.getByLabel("বাংলায় পণ্যের নাম")).toHaveValue(NAME_BN);
  await expect(bangla.getByLabel("বাংলায় পণ্যের নাম")).toHaveAttribute("lang", "bn");
  await expect(bangla.getByLabel("বাংলায় বিবরণ")).toBeVisible();
  await expect(bangla.getByLabel("ওয়ারেন্টির শর্ত (বাংলা)")).toBeDisabled();
  await expect(bangla.locator("#product_content_status")).toContainText("ডিস্ট্রিবিউটরের লেখা");
  // Back to English for the specs that follow (the choice is remembered in this browser only).
  await openScreen(page, "/products-overview");
  await page.getByRole("button", { name: "EN", exact: true }).click();

  // A Manager may write the warranty terms.
  const managerContext = await browser.newContext({
    storageState: staffState("manager"),
    extraHTTPHeaders: { "x-forwarded-proto": "https" },
  });
  const managerPage = await managerContext.newPage();
  await managerPage.goto(`/app/products/${product.id}`, { waitUntil: "domcontentloaded" });
  const managed = notes(managerPage);
  await managed.getByLabel("Warranty terms (English)").fill("2 years brand warranty.");
  await managed.getByRole("button", { name: "Save", exact: true }).click();
  await expect(managerPage.getByText("Product notes saved").first()).toBeVisible();
  await managerContext.close();
  expect(await metadata()).toMatchObject({ warranty_text: "2 years brand warranty." });

  await ok(await owner.delete(`/admin/products/${product.id}`));
});
