import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import {
  createInventoryLevelsWorkflow,
  createProductCategoriesWorkflow,
  createProductsWorkflow,
  updateProductVariantsWorkflow,
} from "@medusajs/medusa/core-flows";
import { ATTRIBUTE_MODULE } from "../modules/attribute";
import type AttributeModuleService from "../modules/attribute/service";
import { BRAND_MODULE } from "../modules/brand";
import type BrandModuleService from "../modules/brand/service";
import { PRICING_EXTRAS_MODULE } from "../modules/pricing-extras";
import type PricingExtrasModuleService from "../modules/pricing-extras/service";
import { CATALOGUE_ATTRIBUTES } from "./catalogue-attributes";
import { CURRENCY } from "./seed-store";

/**
 * Loads `catalogue_merged.json` (packages/catalogue-import, #60–#63) into Medusa (#64).
 *
 * Idempotent per `product.external_id` (= ERP id): a second run creates nothing. Existing
 * products only get price, cost and call-for-price refreshed (pre-launch refresh, #67); names,
 * copy, status and handles that staff may have edited are left alone. Stock is NOT imported from
 * the ERP (untrusted, HANDOFF §5): each variant gets a level of 0 at the showroom until the
 * go-live count (N6). Backorders are always off (no selling on order, HANDOFF §2.6).
 */

/** The fields of one catalogue_merged.json product that the loader reads. */
export type ImportProduct = {
  erp_id: number;
  external_id: string;
  sku: string;
  handle: string;
  name: string;
  erp_name: string;
  model_number: string | null;
  mpn: string | null;
  brand: { name: string; handle: string } | null;
  category: { handle: string; path: string; is_leaf: boolean };
  prices: { cash: number | null; card: number | null; cost: number | null };
  call_for_price: boolean;
  metadata: Record<string, unknown>;
  warranty: number | null;
  content: {
    short_description: string;
    key_specs: Record<string, string>;
    features: string[];
  } | null;
  research: { confidence: string } | null;
  attributes: Record<string, string | number | boolean | string[]>;
  needs_check: boolean;
  status: "published" | "call_for_price" | "draft" | "discontinued" | "excluded";
  published: boolean;
};

export type ImportCategory = { handle: string; parent: string | null; name: string };

export type ImportAction = "create" | "update" | "unchanged" | "skip";
export type ImportReportRow = {
  erp_id: number;
  handle: string;
  action: ImportAction;
  status: string;
  notes: string;
};

export type ImportResult = {
  dryRun: boolean;
  counts: Record<ImportAction, number> & { categories: number; brands: number };
  rows: ImportReportRow[];
};

const BATCH = 50;
const chunks = <T>(list: T[], size = BATCH): T[][] =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) =>
    list.slice(i * size, i * size + size),
  );

/** Attribute values as the attribute module expects them (enum_multi accepts "PoE/12V"). */
export function toAttributeInput(values: ImportProduct["attributes"]): Record<string, unknown> {
  const types = new Map(CATALOGUE_ATTRIBUTES.map((a) => [a.key, a.type]));
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    if (!types.has(key)) continue; // unknown keys are reported by the caller
    out[key] =
      types.get(key) === "enum_multi" && typeof value === "string"
        ? value
            .split(/[/,+]/)
            .map((v) => v.trim().toLowerCase())
            .filter(Boolean)
        : value;
  }
  return out;
}

export async function importCatalogue(
  container: MedusaContainer,
  input: { categories: ImportCategory[]; products: ImportProduct[] },
  options: { dryRun?: boolean; now?: Date } = {},
): Promise<ImportResult> {
  const dryRun = options.dryRun ?? false;
  const now = options.now ?? new Date();
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const link = container.resolve(ContainerRegistrationKeys.LINK);
  const productModule = container.resolve(Modules.PRODUCT);
  const inventory = container.resolve(Modules.INVENTORY);
  const brands = container.resolve<BrandModuleService>(BRAND_MODULE);
  const attributes = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
  const pricing = container.resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE);

  const [store] = await container.resolve(Modules.STORE).listStores({});
  const salesChannelId = store?.default_sales_channel_id;
  const locationId = store?.default_location_id;
  if (!salesChannelId || !locationId) {
    throw new Error("Store has no default sales channel or location: run the store seed first");
  }

  const rows: ImportReportRow[] = [];
  const counts = { create: 0, update: 0, unchanged: 0, skip: 0, categories: 0, brands: 0 };
  const report = (p: ImportProduct, action: ImportAction, notes = "") => {
    counts[action]++;
    rows.push({ erp_id: p.erp_id, handle: p.handle, action, status: p.status, notes });
  };

  // 1. Category tree (parents before children; existing categories are left as they are).
  const existingCats = await productModule.listProductCategories(
    { handle: input.categories.map((c) => c.handle) },
    { take: null },
  );
  const categoryId = new Map(existingCats.map((c) => [c.handle, c.id]));
  const pending = input.categories.filter((c) => !categoryId.has(c.handle));
  while (pending.length) {
    const ready = pending.filter((c) => !c.parent || categoryId.has(c.parent));
    if (!ready.length)
      throw new Error(`Category parent missing for: ${pending.map((c) => c.handle).join(", ")}`);
    counts.categories += ready.length;
    if (!dryRun) {
      const { result } = await createProductCategoriesWorkflow(container).run({
        input: {
          product_categories: ready.map((c) => ({
            name: c.name,
            handle: c.handle,
            is_active: true,
            parent_category_id: c.parent ? categoryId.get(c.parent)! : null,
          })),
        },
      });
      for (const c of result) categoryId.set(c.handle, c.id);
    } else {
      for (const c of ready) categoryId.set(c.handle, `dry:${c.handle}`);
    }
    for (const c of ready) pending.splice(pending.indexOf(c), 1);
  }

  // 2. Brands by handle.
  const wantedBrands = new Map(
    input.products.filter((p) => p.brand).map((p) => [p.brand!.handle, p.brand!.name]),
  );
  const existingBrands = await brands.listBrands(
    { handle: [...wantedBrands.keys()] },
    { take: null },
  );
  const brandId = new Map(existingBrands.map((b) => [b.handle, b.id]));
  const newBrands = [...wantedBrands].filter(([handle]) => !brandId.has(handle));
  counts.brands = newBrands.length;
  if (!dryRun && newBrands.length) {
    const created = await brands.createBrands(
      newBrands.map(([handle, name]) => ({ name, handle })),
    );
    for (const b of created) brandId.set(b.handle, b.id);
  }

  // 3. Attribute definitions (create missing; staff edits to existing ones are kept).
  const existingAttrs = await attributes.listAttributes({}, { take: null });
  const missingAttrs = CATALOGUE_ATTRIBUTES.filter(
    (a) => !existingAttrs.some((e) => e.key === a.key),
  );
  if (!dryRun && missingAttrs.length) {
    await attributes.createAttributes(
      missingAttrs.map((a) => ({
        ...a,
        options: (a.options ?? null) as Record<string, unknown> | null,
      })),
    );
  }

  // 4. Products, upserted by external_id.
  const toImport = input.products.filter((p) => {
    if (p.status === "excluded") report(p, "skip", "excluded by owner rule");
    return p.status !== "excluded";
  });
  const existing = new Map<string, { id: string; variantId: string }>();
  for (const batch of chunks(toImport)) {
    const found = await productModule.listProducts(
      { external_id: batch.map((p) => p.external_id) },
      { relations: ["variants"], take: null },
    );
    for (const p of found) existing.set(p.external_id!, { id: p.id, variantId: p.variants[0]!.id });
  }

  const creates = toImport.filter((p) => !existing.has(p.external_id));
  for (const batch of chunks(creates)) {
    if (dryRun) {
      batch.forEach((p) => report(p, "create", p.published ? "" : "draft"));
      continue;
    }
    const { result } = await createProductsWorkflow(container).run({
      input: {
        products: batch.map((p) => ({
          title: p.name,
          handle: p.handle,
          status: p.published ? ProductStatus.PUBLISHED : ProductStatus.DRAFT,
          external_id: p.external_id,
          description: p.content?.short_description || undefined,
          category_ids: [categoryId.get(p.category.handle)!].filter(Boolean),
          sales_channels: [{ id: salesChannelId }],
          options: [{ title: "Default", values: ["Default"] }],
          metadata: {
            ...p.metadata,
            erp_id: p.erp_id,
            erp_name: p.erp_name,
            model_number: p.model_number,
            mpn: p.mpn,
            warranty: p.warranty,
            key_specs: p.content?.key_specs ?? {},
            features: p.content?.features ?? [],
            research_confidence: p.research?.confidence ?? null,
            needs_check: p.needs_check,
            primary_category_id: categoryId.get(p.category.handle) ?? null,
          },
          variants: [
            {
              title: "Default",
              sku: p.sku,
              options: { Default: "Default" },
              manage_inventory: true,
              allow_backorder: false,
              prices:
                p.prices.cash === null ? [] : [{ currency_code: CURRENCY, amount: p.prices.cash }],
            },
          ],
        })),
      },
    });
    for (const created of result) {
      const p = batch.find((b) => b.external_id === created.external_id)!;
      existing.set(p.external_id, { id: created.id, variantId: created.variants[0]!.id });
      report(p, "create", p.published ? "" : `draft (${p.status})`);
    }
  }

  // 5. Refresh price on products that already existed.
  const updates = toImport.filter((p) => !creates.includes(p));
  for (const batch of chunks(updates)) {
    const { data } = await query.graph({
      entity: "product_variant",
      fields: ["id", "prices.amount", "prices.currency_code"],
      filters: { id: batch.map((p) => existing.get(p.external_id)!.variantId) },
    });
    const priceOf = new Map(
      (
        data as unknown as { id: string; prices?: { amount: number; currency_code: string }[] }[]
      ).map((v) => [v.id, v.prices?.find((x) => x.currency_code === CURRENCY)?.amount ?? null]),
    );
    for (const p of batch) {
      const variantId = existing.get(p.external_id)!.variantId;
      if ((priceOf.get(variantId) ?? null) === p.prices.cash) {
        report(p, "unchanged");
        continue;
      }
      if (!dryRun && p.prices.cash !== null) {
        await updateProductVariantsWorkflow(container).run({
          input: {
            selector: { id: variantId },
            update: { prices: [{ currency_code: CURRENCY, amount: p.prices.cash }] },
          },
        });
      }
      report(p, "update", `price ${priceOf.get(variantId) ?? "none"} → ${p.prices.cash ?? "none"}`);
    }
  }
  if (dryRun) return { dryRun, counts, rows };

  const all = toImport.map((p) => ({ p, ...existing.get(p.external_id)! }));

  // 6. Showroom inventory level (0 until the go-live count) for every variant.
  for (const batch of chunks(all)) {
    const { data } = await query.graph({
      entity: "product_variant",
      fields: ["id", "inventory_items.inventory_item_id"],
      filters: { id: batch.map((x) => x.variantId) },
    });
    const itemIds = (data as unknown as { inventory_items?: { inventory_item_id: string }[] }[])
      .flatMap((v) => v.inventory_items ?? [])
      .map((i) => i.inventory_item_id);
    const levels = await inventory.listInventoryLevels(
      { inventory_item_id: itemIds, location_id: locationId },
      { take: null },
    );
    const missing = itemIds.filter((id) => !levels.some((l) => l.inventory_item_id === id));
    if (missing.length) {
      await createInventoryLevelsWorkflow(container).run({
        input: {
          inventory_levels: missing.map((inventory_item_id) => ({
            inventory_item_id,
            location_id: locationId,
            stocked_quantity: 0,
          })),
        },
      });
    }
  }

  // 7. Brand links (only where the product has none: a brand changed in the admin is kept).
  for (const batch of chunks(all.filter((x) => x.p.brand))) {
    const { data } = await query.graph({
      entity: "product",
      fields: ["id", "brand.id"],
      filters: { id: batch.map((x) => x.id) },
    });
    const linked = new Set(
      (data as unknown as { id: string; brand?: { id: string } | null }[])
        .filter((d) => d.brand)
        .map((d) => d.id),
    );
    const toLink = batch.filter((x) => !linked.has(x.id));
    if (toLink.length) {
      await link.create(
        toLink.map((x) => ({
          [Modules.PRODUCT]: { product_id: x.id },
          [BRAND_MODULE]: { brand_id: brandId.get(x.p.brand!.handle)! },
        })),
      );
    }
  }

  // 8. Typed attribute values (an invalid value is reported; the product is still imported).
  for (const { p, id } of all) {
    const unknown = Object.keys(p.attributes).filter(
      (k) => !CATALOGUE_ATTRIBUTES.some((a) => a.key === k),
    );
    try {
      await attributes.setProductAttributeValues(id, toAttributeInput(p.attributes));
      if (unknown.length) appendNote(rows, p, `unknown attributes skipped: ${unknown.join(" ")}`);
    } catch (err) {
      appendNote(rows, p, `attributes not set: ${(err as Error).message}`);
    }
  }

  // 9. Cost (role-protected) and price info (call for price; no card price at launch).
  for (const batch of chunks(all)) {
    const variantIds = batch.map((x) => x.variantId);
    const [costs, infos] = await Promise.all([
      pricing.listVariantCosts({ variant_id: variantIds }, { take: null }),
      pricing.listVariantPriceInfos({ variant_id: variantIds }, { take: null }),
    ]);
    const costBy = new Map(costs.map((c) => [c.variant_id, c]));
    const infoBy = new Map(infos.map((i) => [i.variant_id, i]));

    const newCosts = batch.filter((x) => x.p.prices.cost !== null && !costBy.has(x.variantId));
    const changedCosts = batch.filter((x) => {
      const c = costBy.get(x.variantId);
      return c && x.p.prices.cost !== null && Number(c.cost_amount) !== Math.round(x.p.prices.cost);
    });
    if (newCosts.length) {
      await pricing.createVariantCosts(
        newCosts.map((x) => ({
          variant_id: x.variantId,
          cost_amount: Math.round(x.p.prices.cost!),
          source: "erp_import" as const,
        })),
      );
    }
    if (changedCosts.length) {
      await pricing.updateVariantCosts(
        changedCosts.map((x) => ({
          id: costBy.get(x.variantId)!.id,
          cost_amount: Math.round(x.p.prices.cost!),
          source: "erp_import" as const,
        })),
      );
    }

    const newInfos = batch.filter((x) => !infoBy.has(x.variantId));
    const changedInfos = batch.filter((x) => {
      const i = infoBy.get(x.variantId);
      return i && i.call_for_price !== x.p.call_for_price;
    });
    if (newInfos.length) {
      await pricing.createVariantPriceInfos(
        newInfos.map((x) => ({
          variant_id: x.variantId,
          call_for_price: x.p.call_for_price,
          card_amount: null,
          price_updated_at: now,
        })),
      );
    }
    if (changedInfos.length) {
      await pricing.updateVariantPriceInfos(
        changedInfos.map((x) => ({
          id: infoBy.get(x.variantId)!.id,
          call_for_price: x.p.call_for_price,
          price_updated_at: now,
        })),
      );
    }
  }

  return { dryRun, counts, rows };
}

function appendNote(rows: ImportReportRow[], p: ImportProduct, note: string) {
  const row = rows.find((r) => r.erp_id === p.erp_id);
  if (row) row.notes = [row.notes, note].filter(Boolean).join("; ");
}

/** The report as CSV (one row per product). */
export function reportCsv(rows: ImportReportRow[]): string {
  const cell = (v: string | number) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return (
    [
      "erp_id,handle,action,status,notes",
      ...rows.map((r) => [r.erp_id, r.handle, r.action, r.status, r.notes].map(cell).join(",")),
    ].join("\n") + "\n"
  );
}
