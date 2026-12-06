import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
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
  model_number: string | null;
  /** model without `-`, `/`, `.` and spaces, lower case: `ipc3612` finds `IPC3612LB-AF28K-DL`. */
  model_compact: string | null;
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
  /** Lowest price (whole BDT) in the store currency as a card shows it (an active sale applied); null when call for price or unpriced. */
  price: number | null;
  /** Former price of the cheapest variant when it is on sale (above `price`); absent otherwise. */
  compare_at?: number;
  /** `metadata.needs_photo`: the card shows the placeholder, whatever the thumbnail. */
  needs_photo: boolean;
  call_for_price: boolean;
  stock_state: StockState;
  in_stock: boolean;
  /** 0 in stock, 1 low, 2 out: sorts out of stock last. */
  stock_rank: number;
  seo_noindex: boolean;
  /** Sold by the metre (`metadata.unit = "m"`): cards show the price as per metre. */
  per_metre: boolean;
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

type PriceRow = {
  amount?: unknown;
  currency_code?: string;
  price_list_id?: string | null;
  rules_count?: number | null;
  price_list?: {
    status?: string;
    type?: string;
    starts_at?: string | Date | null;
    ends_at?: string | Date | null;
    rules_count?: number | null;
  } | null;
};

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
    prices?: PriceRow[];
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
  "variants.prices.amount",
  "variants.prices.currency_code",
  "variants.prices.price_list_id",
  "variants.prices.rules_count",
  "variants.prices.price_list.status",
  "variants.prices.price_list.type",
  "variants.prices.price_list.starts_at",
  "variants.prices.price_list.ends_at",
  "variants.prices.price_list.rules_count",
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

/** An active sale price that applies to everyone: no customer group or other rule. */
function activeSale(pr: PriceRow, now: Date): boolean {
  const l = pr.price_list;
  if (!l || l.status !== "active" || l.type !== "sale") return false;
  if (l.rules_count || pr.rules_count) return false;
  if (l.starts_at && new Date(l.starts_at) > now) return false;
  if (l.ends_at && new Date(l.ends_at) < now) return false;
  return true;
}

/**
 * The card's price and former price, by the storefront's rule (`toCardProduct`): the cheapest
 * variant by its price now (base, or an active sale); `compareAt` is that variant's base price
 * when it is higher. Null price: nothing priced in `currency`.
 */
export function cardPrice(
  variants: { prices?: PriceRow[] }[] | null | undefined,
  currency: string | null,
  now: Date = new Date(),
): { price: number | null; compareAt?: number } {
  let best: { price: number; base: number } | undefined;
  for (const v of variants ?? []) {
    const rows = (v.prices ?? []).filter((pr) => !currency || pr.currency_code === currency);
    const base = Math.min(
      ...rows
        .filter((pr) => !pr.price_list_id)
        .map((pr) => Number(pr.amount))
        .filter(Number.isFinite),
    );
    if (!Number.isFinite(base)) continue;
    const sales = rows
      .filter((pr) => pr.price_list_id && activeSale(pr, now))
      .map((pr) => Number(pr.amount))
      .filter(Number.isFinite);
    const price = Math.min(base, ...sales);
    if (!best || price < best.price) best = { price, base };
  }
  if (!best) return { price: null };
  return best.base > best.price
    ? { price: best.price, compareAt: best.base }
    : { price: best.price };
}

/** The variant a card can add without asking: the only one. Several variants: none. */
export function soleVariantId(variants: { id?: string }[] | null | undefined): string | undefined {
  return variants?.length === 1 ? variants[0]!.id : undefined;
}

/** More than one variant: the shopper chooses on the product page. */
export function hasOptions(variants: unknown[] | null | undefined): boolean {
  return (variants?.length ?? 0) > 1;
}

async function storeCurrency(container: MedusaContainer): Promise<string | null> {
  const [store] = await container
    .resolve(Modules.STORE)
    .listStores({}, { relations: ["supported_currencies"], take: 1 });
  return store?.supported_currencies?.find((c) => c.is_default)?.currency_code ?? null;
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
  const [{ data: products }, { data: categories }, currency] = await Promise.all([
    query.graph({
      entity: "product",
      fields: PRODUCT_FIELDS,
      filters: ids ? { id: ids } : {},
    }),
    query.graph({
      entity: "product_category",
      fields: ["id", "handle", "name", "parent_category_id", "metadata"],
    }),
    storeCurrency(container),
  ]);
  const byId = new Map((categories as Category[]).map((c) => [c.id, c]));
  const published = (products as ProductRow[]).filter((p) => p.status === "published");
  const stock = await getStockState(
    container,
    published.map((p) => p.id),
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
    const { price, compareAt } = cardPrice(p.variants, currency);
    const s = stock[p.id]!.stock_state;
    const variantId = soleVariantId(p.variants);
    return {
      id: p.id,
      handle: p.handle,
      title: p.title,
      model_number: model,
      model_compact: compactModel(model),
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
      seo_noindex: meta.seo_noindex === true || meta.seo_noindex === "true",
      per_metre: meta.unit === "m",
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
