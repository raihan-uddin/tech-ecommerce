import type { MedusaContainer } from "@medusajs/framework/types";
import { MedusaError, Modules } from "@medusajs/framework/utils";

/** Shown to staff; the বাংলা text is in admin/lib/sdk.ts. */
export const TEMPLATE_NOT_SET_UP =
  "The template cannot be made yet: your shop has no default currency or sales channel. Set them in Settings → Store.";

/**
 * The CSV file staff start from to add new products (issue 1994), with the shop's own currency and
 * sales channel. The import check finds the example row by "EXAMPLE" in the price and refuses it.
 */
export async function productImportTemplate(container: MedusaContainer): Promise<string> {
  const [store] = await container
    .resolve(Modules.STORE)
    .listStores({}, { relations: ["supported_currencies"], take: 1 });
  const currency = store?.supported_currencies?.find((c) => c.is_default)?.currency_code;
  const channel = store?.default_sales_channel_id;
  if (!currency || !channel) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, TEMPLATE_NOT_SET_UP);
  }
  const example = {
    "Product Handle": "sample-camera",
    "Product Title": "Sample camera 4MP",
    "Product Description": "Example: describe the product here. / উদাহরণ: পণ্যের বর্ণনা এখানে লিখুন।",
    "Product Status": "draft",
    "Product Sales Channel 1": channel,
    "Variant Title": "Standard",
    "Variant SKU": "SAMPLE-1",
    "Variant Manage Inventory": "TRUE",
    "Variant Allow Backorder": "FALSE",
    "Variant Option 1 Name": "Type",
    "Variant Option 1 Value": "Standard",
    [`Variant Price ${currency.toUpperCase()}`]: "4500 (EXAMPLE: delete this row)",
  };
  // The mark at the start (BOM) keeps Bangla readable in Excel. No cell has a comma or a quote, so
  // none is quoted: Medusa's reader stops at a quote right after the mark.
  const rows = [Object.keys(example), Object.values(example)].map((r) => r.join(","));
  return `\uFEFF${rows.join("\r\n")}\r\n`;
}
