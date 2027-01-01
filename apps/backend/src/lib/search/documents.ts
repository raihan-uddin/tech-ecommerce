import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, QueryContext } from "@medusajs/framework/utils";
import { isRedirectedToSuccessor } from "../discontinued";
import { COUNTRY, CURRENCY } from "../seed-store";
import { quantityRule, saleUnit, type SaleUnit } from "../sale-unit";
import { withExpectedDates } from "../expected-restock";
import { banglaWords } from "./bangla";
import { getStockState, type StockState } from "../stock-state";

/**
 * The Meilisearch `products` document (ADR 0007; contract in modules-and-apis.md §2.1).
 * Built only from public catalogue data. **Never** cost, margin, supplier or the exact stock
 * quantity (#285): `variant_cost` has no link, so it cannot be selected here at all.
 */
export type SearchDocument = {
  id: string;
  handle: string;
  title: string;
  /** `metadata.title_bn` (issue 303), composed Unicode; absent when the product has none. */
  title_bn?: string;
  /** What a search reads of `title_bn` (`banglaWords`): never shown. */
  title_bn_words?: string;
  model_number: string | null;
  /** model without `-`, `/`, `.` and spaces, lower case: `ipc3612` finds `IPC3612LB-AF28K-DL`. */
  model_compact: string | null;
  /** The SKU of every variant (issue 2103): the product number the product page shows. */
  skus: string[];
  /** The same without separators, lower case: `shop0188` finds `SHOP-0188`. */
  skus_compact: string[];
  brand: string | null;
  brand_handle: string | null;
  /** The product's categories and all their ancestors. */
  category_ids: string[];
  category_handles: string[];
  category_names_en: string[];
  category_names_bn: string[];
  /** One "Root > … > Leaf" per assigned category, for display. */
  category_paths: string[];
  /** Typed spec values by attribute key: enum/text → string, enum_multi → string[], number, boolean. */
  attrs: Record<string, string | string[] | number | boolean>;
  /** Lowest of the variants' calculated prices (Medusa's own, as the Store API returns them for the store's region); null when call for price or unpriced. */
  price: number | null;
  /** That variant's original amount when it is above `price` (on sale); absent otherwise. */
  compare_at?: number;
  /** `metadata.needs_photo`: the card shows the placeholder, whatever the thumbnail. */
  needs_photo: boolean;
  call_for_price: boolean;
  stock_state: StockState;
  in_stock: boolean;
  /** 0 in stock, 1 low, 2 out: sorts out of stock last. */
  stock_rank: number;
  /** `YYYY-MM-DD`, only when out of stock and a restock is expected (issue 319): "Expected ~date". */
  expected_date?: string;
  /**
   * What a shopper can act on, after stock: 0 = a photo and a price, +1 without a photo, +1
   * without a price (call for price or unpriced). Breaks ties in relevance (search).
   */
  quality_rank: number;
  seo_noindex: boolean;
  /**
   * The variant whose price the card shows is sold by the metre (issue 840: the variant's
   * `sold_by`, else the product's `unit = "m"`): cards show the price as per metre.
   */
  per_metre: boolean;
  /** The least a cart line of that variant can hold, and its step (metres; 1 for a piece). */
  min_quantity: number;
  quantity_step: number;
  /** The maker stopped the model (issue 314): never restocked, so cards offer no Notify me. */
  discontinued: boolean;
  /** The card's spec lines: up to 3 "Label: value" from `metadata.key_specs`, in its order. */
  key_specs: string[];
  /** `metadata.warranty` in months; null when none (the card then says no "official warranty"). */
  warranty_months: number | null;
  /** Only when the product has exactly one variant: Add to Cart from a card needs no lookup. */
  variant_id?: string;
  /** Several variants: the card links to the product page ("Choose Options"), never adds one. */
  has_options: boolean;
  thumbnail: string | null;
  /** Unix seconds, for "newest". */
  created_at: number;
};

const STOCK_RANK: Record<StockState, number> = { in: 0, low: 1, out: 2 };

export function compactModel(model: string | null): string | null {
  const c = model?.replace(/[-/.\s_]+/g, "").toLowerCase();
  return c || null;
}

type Category = {
  id: string;
  handle: string;
  name: string;
  parent_category_id: string | null;
  metadata?: Record<string, unknown> | null;
};

/** The category and its ancestors, root first. */
function lineage(id: string, byId: Map<string, Category>): Category[] {
  const out: Category[] = [];
  const seen = new Set<string>();
  for (let c = byId.get(id); c && !seen.has(c.id); c = byId.get(c.parent_category_id ?? "")) {
    seen.add(c.id);
    out.unshift(c);
  }
  return out;
}

type AttrValue = {
  value_text?: string | null;
  value_list?: string[] | null;
  value_number?: unknown;
  value_bool?: boolean | null;
  attribute?: { key?: string; type?: string } | null;
};

export function attrValue(v: AttrValue): string | string[] | number | boolean | null {
  switch (v.attribute?.type) {
    case "enum_multi":
      return v.value_list?.length ? v.value_list : null;
    case "number":
      return v.value_number === null || v.value_number === undefined
        ? null
        : Number(v.value_number);
    case "boolean":
      return typeof v.value_bool === "boolean" ? v.value_bool : null;
    default:
      return v.value_text ?? null;
  }
}

/** Medusa's calculated price for a variant in the store's region and currency. */
type CalculatedPrice = { calculated_amount?: unknown; original_amount?: unknown };

type ProductRow = {
  id: string;
  handle: string;
  title: string;
  status: string;
  thumbnail?: string | null;
  created_at: string | Date;
  metadata?: Record<string, unknown> | null;
  categories?: { id: string }[];
  brand?: { name?: string; handle?: string } | null;
  attribute_values?: AttrValue[];
  variants?: {
    id?: string;
    sku?: string | null;
    metadata?: Record<string, unknown> | null;
    calculated_price?: CalculatedPrice | null;
    price_info?: { call_for_price?: boolean | null } | null;
  }[];
};

const PRODUCT_FIELDS = [
  "id",
  "handle",
  "title",
  "status",
  "thumbnail",
  "created_at",
  "metadata",
  "categories.id",
  "brand.name",
  "brand.handle",
  "attribute_values.value_text",
  "attribute_values.value_list",
  "attribute_values.value_number",
  "attribute_values.value_bool",
  "attribute_values.attribute.key",
  "attribute_values.attribute.type",
  "variants.id",
  "variants.sku",
  "variants.metadata",
  "variants.price_info.call_for_price",
];

/** `metadata.manufacturer_discontinued` (issue 314), as the storefront's product page reads it. */
export function isDiscontinued(metadata: Record<string, unknown> | null | undefined): boolean {
  return metadata?.manufacturer_discontinued === true;
}

/**
 * The card's spec lines, exactly as the storefront builds them from the Store API product
 * (`toCardProduct`): the first 3 text or number entries of `metadata.key_specs`, "Label: value".
 */
export function keySpecs(metadata: Record<string, unknown> | null | undefined): string[] {
  const specs = metadata?.key_specs;
  if (!specs || typeof specs !== "object") return [];
  return Object.entries(specs as Record<string, unknown>)
    .filter(([, v]) => typeof v === "string" || typeof v === "number")
    .slice(0, 3)
    .map(([k, v]) => `${k}: ${v}`);
}

/** `metadata.title_bn` as it is searched and shown (NFC, whoever wrote it); undefined when none. */
export function banglaTitle(
  metadata: Record<string, unknown> | null | undefined,
): string | undefined {
  const title = metadata?.title_bn;
  return typeof title === "string" ? title.normalize("NFC").trim() || undefined : undefined;
}

/** `metadata.warranty` in months, or null when there is none. */
export function warrantyMonths(
  metadata: Record<string, unknown> | null | undefined,
): number | null {
  const months = Number(metadata?.warranty);
  return months > 0 ? months : null;
}

/** `metadata.needs_photo`, as the storefront's `productPhoto` reads it. */
export function needsPhoto(metadata: Record<string, unknown> | null | undefined): boolean {
  return metadata?.needs_photo === true;
}

/**
 * The card's price and former price from Medusa's calculated prices, by the storefront's rule
 * (`toCardProduct`): the variant with the lowest calculated amount; `compareAt` is its original
 * amount when that is higher. Which price applies (sales, dates, rules) is Medusa's decision
 * alone. Null price: no variant has a price.
 */
export function cardPrice(
  variants: { calculated_price?: CalculatedPrice | null }[] | null | undefined,
): { price: number | null; compareAt?: number } {
  const c = cheapestVariant(variants)?.calculated_price;
  if (!c) return { price: null };
  const price = Number(c.calculated_amount);
  const original = Number(c.original_amount);
  return original > price ? { price, compareAt: original } : { price };
}

/** The variant with the lowest calculated amount (the first of equals); none without a price. */
function cheapestVariant<V extends { calculated_price?: CalculatedPrice | null }>(
  variants: V[] | null | undefined,
): V | undefined {
  let best: { variant: V; price: number } | undefined;
  for (const variant of variants ?? []) {
    const c = variant.calculated_price;
    if (c?.calculated_amount === null || c?.calculated_amount === undefined) continue;
    const price = Number(c.calculated_amount);
    if (!Number.isFinite(price) || (best && best.price <= price)) continue;
    best = { variant, price };
  }
  return best?.variant;
}

/**
 * How the card's variant is sold (issue 840), by the storefront's rule (`toCardProduct`): the
 * variant whose price the card shows; without any price, the first variant.
 */
export function cardSaleUnit(
  variants:
    | { metadata?: Record<string, unknown> | null; calculated_price?: CalculatedPrice | null }[]
    | null
    | undefined,
  productMetadata: Record<string, unknown> | null | undefined,
): SaleUnit {
  return saleUnit((cheapestVariant(variants) ?? variants?.[0])?.metadata, productMetadata);
}

/** The variant a card can add without asking: the only one. Several variants: none. */
export function soleVariantId(variants: { id?: string }[] | null | undefined): string | undefined {
  return variants?.length === 1 ? variants[0]!.id : undefined;
}

/** More than one variant: the shopper chooses on the product page. */
export function hasOptions(variants: unknown[] | null | undefined): boolean {
  return (variants?.length ?? 0) > 1;
}

/**
 * The pricing context of the storefront's Store API calls: the shop's region (issue 2440: the one
 * the storefront sells in, Bangladesh in BDT) and its currency; without it the store's default
 * region, then its default currency. Null when the store has none: nothing can be priced.
 */
export async function pricingContext(
  container: MedusaContainer,
): Promise<{ currency_code: string; region_id?: string } | null> {
  // The storefront's region (apps/storefront/src/lib/data/regions.ts). A country is in one region
  // at most, so there is one. Without it, the store's default region.
  const shop = (
    await container
      .resolve(Modules.REGION)
      .listRegions({ currency_code: CURRENCY }, { relations: ["countries"], take: null })
  ).find((r) => r.countries.some((c) => c.iso_2 === COUNTRY));
  if (shop) return { region_id: shop.id, currency_code: shop.currency_code };
  const [store] = await container
    .resolve(Modules.STORE)
    .listStores({}, { relations: ["supported_currencies"], take: 1 });
  if (store?.default_region_id) {
    const [region] = await container
      .resolve(Modules.REGION)
      .listRegions({ id: store.default_region_id }, { take: 1 });
    if (region) return { region_id: region.id, currency_code: region.currency_code };
  }
  const currency = store?.supported_currencies?.find((c) => c.is_default)?.currency_code;
  return currency ? { currency_code: currency } : null;
}

/**
 * Documents for the given products (all products when `ids` is undefined). Products that are
 * missing or not published come back in `remove`.
 */
export async function buildSearchDocuments(
  container: MedusaContainer,
  ids?: string[],
): Promise<{ docs: SearchDocument[]; remove: string[] }> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const pricing = await pricingContext(container);
  const [{ data: products }, { data: categories }] = await Promise.all([
    // Prices are Medusa's own calculation, as in the Store API (`calculated_price`).
    query.graph({
      entity: "product",
      fields: pricing ? [...PRODUCT_FIELDS, "variants.calculated_price.*"] : PRODUCT_FIELDS,
      filters: ids ? { id: ids } : {},
      ...(pricing ? { context: { variants: { calculated_price: QueryContext(pricing) } } } : {}),
    }),
    query.graph({
      entity: "product_category",
      fields: ["id", "handle", "name", "parent_category_id", "metadata"],
    }),
  ]);
  const byId = new Map((categories as Category[]).map((c) => [c.id, c]));
  const published = (products as ProductRow[]).filter(
    (p) => p.status === "published" && !isRedirectedToSuccessor(p.metadata),
  );
  const stock = await withExpectedDates(
    container,
    await getStockState(
      container,
      published.map((p) => p.id),
    ),
  );

  const docs = published.map((p): SearchDocument => {
    const meta = p.metadata ?? {};
    const model = typeof meta.model_number === "string" ? meta.model_number : null;
    const lines = (p.categories ?? []).map((c) => lineage(c.id, byId)).filter((l) => l.length);
    const cats = [...new Map(lines.flat().map((c) => [c.id, c])).values()];
    const attrs: SearchDocument["attrs"] = {};
    for (const v of p.attribute_values ?? []) {
      const key = v.attribute?.key;
      const value = attrValue(v);
      if (key && value !== null) attrs[key] = value;
    }
    const callForPrice = (p.variants ?? []).some((v) => v.price_info?.call_for_price === true);
    const { price, compareAt } = cardPrice(p.variants);
    const s = stock[p.id]!.stock_state;
    const variantId = soleVariantId(p.variants);
    const unit = cardSaleUnit(p.variants, meta);
    const quantity = quantityRule(unit);
    const titleBn = banglaTitle(meta);
    const titleBnWords = titleBn && banglaWords(titleBn);
    const skus = [
      ...new Set((p.variants ?? []).flatMap((v) => (v.sku?.trim() ? [v.sku.trim()] : []))),
    ];
    return {
      id: p.id,
      handle: p.handle,
      title: p.title,
      ...(titleBn ? { title_bn: titleBn } : {}),
      ...(titleBnWords ? { title_bn_words: titleBnWords } : {}),
      model_number: model,
      model_compact: compactModel(model),
      skus,
      skus_compact: skus.flatMap((sku) => compactModel(sku) ?? []),
      brand: p.brand?.name ?? null,
      brand_handle: p.brand?.handle ?? null,
      category_ids: cats.map((c) => c.id),
      category_handles: cats.map((c) => c.handle),
      category_names_en: cats.map((c) => c.name),
      category_names_bn: cats.flatMap((c) =>
        typeof c.metadata?.name_bn === "string" ? [c.metadata.name_bn] : [],
      ),
      category_paths: lines.map((l) => l.map((c) => c.name).join(" > ")),
      attrs,
      price: callForPrice ? null : price,
      ...(!callForPrice && compareAt ? { compare_at: compareAt } : {}),
      needs_photo: needsPhoto(meta),
      call_for_price: callForPrice,
      stock_state: s,
      in_stock: s !== "out",
      stock_rank: STOCK_RANK[s],
      ...(stock[p.id]!.expected_date ? { expected_date: stock[p.id]!.expected_date } : {}),
      quality_rank:
        (needsPhoto(meta) || !p.thumbnail ? 1 : 0) + (callForPrice || price === null ? 1 : 0),
      seo_noindex: meta.seo_noindex === true || meta.seo_noindex === "true",
      per_metre: unit.soldBy === "metre",
      min_quantity: quantity.min,
      quantity_step: quantity.step,
      discontinued: isDiscontinued(meta),
      key_specs: keySpecs(meta),
      warranty_months: warrantyMonths(meta),
      ...(variantId ? { variant_id: variantId } : {}),
      has_options: hasOptions(p.variants),
      thumbnail: p.thumbnail ?? null,
      created_at: Math.floor(new Date(p.created_at).getTime() / 1000),
    };
  });
  const kept = new Set(docs.map((d) => d.id));
  const remove = ids ? ids.filter((id) => !kept.has(id)) : [];
  return { docs, remove };
}
