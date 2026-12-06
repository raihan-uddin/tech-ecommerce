import type { StockState } from "@technova/ui";
import type { Locale } from "next-intl";
import bn from "../../../messages/bn.json" with { type: "json" };
import { seoOverrides } from "../seo-metadata.ts";
import { productNoindex, toCardProduct, type CardProduct, type ProductRecord } from "./products.ts";

/** Product page fields on top of the card fields (lib/data/products.ts DETAIL_FIELDS). */
export interface ProductDetailRecord extends ProductRecord {
  description?: string | null;
  images?: { url: string }[] | null;
  categories?: { id: string }[] | null;
  /** Read-only link from the brand module (#299). */
  brand?: { name: string; handle: string } | null;
  /** Typed attribute values (#302); label and unit come from the attribute. */
  attribute_values?:
    | {
        value_text?: string | null;
        value_list?: string[] | null;
        value_number?: number | string | null;
        value_bool?: boolean | null;
        attribute?: {
          key: string;
          label?: { en?: string; bn?: string } | null;
          unit?: string | null;
          type?: string | null;
          /** enum / enum_multi: the allowed values with their labels (#712 store allowlist). */
          options?: { value: string; label?: { en?: string; bn?: string } | null }[] | null;
        } | null;
      }[]
    | null;
  variants?:
    | (NonNullable<ProductRecord["variants"]>[number] & {
        id: string;
        sku?: string | null;
        price_info?: { call_for_price?: boolean | null; card_amount?: number | null } | null;
      })[]
    | null;
}

/** One spec row; `value` is null for a yes/no attribute (the page prints Yes / No). */
export interface SpecRow {
  label: string;
  value: string | null;
  bool?: boolean;
}

export interface ProductDetail {
  id: string;
  handle: string;
  path: string;
  title: string;
  description: string | null;
  brand: { name: string; handle: string } | null;
  model: string | null;
  sku: string | null;
  mpn: string | null;
  /** Warranty in months (ERP value), when set. */
  warrantyMonths: number | null;
  /** Product photos; empty when the product has no photo yet (`needs_photo`). */
  images: string[];
  features: string[];
  specs: SpecRow[];
  /** `metadata.key_specs` as text (English): compared with similar products (`sharedSpecs`). */
  keySpecs: Record<string, string>;
  /** The variant the buy box adds to the cart (launch products have one variant). */
  variantId: string | null;
  /** Cash price; null = call for price. */
  price: number | null;
  /** Card / regular price (display only), when set and above the cash price. */
  card?: number;
  compareAt?: number;
  /** null = unknown (no stock_state from the backend): no badge, Add to cart allowed. */
  stock: StockState | null;
  quantity?: number;
  /** Sold by the metre (`metadata.unit = "m"`): price is per metre, quantity in metres. */
  perMetre: boolean;
  /**
   * The maker stopped this model (`metadata.manufacturer_discontinued`, issue 314): sold while
   * stock lasts, then no "Notify me" because it is not restocked.
   */
  discontinued: boolean;
  noindex: boolean;
  categoryIds: string[];
  /** Per-entity SEO overrides from Medusa metadata (issue 852 / #262). */
  seoTitle?: string;
  seoDescription?: string;
  ogImage?: string;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** A `{en, bn}` label in `locale`, falling back to English (Bangla labels are optional). */
export const localLabel = (l: { en?: string; bn?: string } | null | undefined, locale: Locale) =>
  (locale === "bn" ? l?.bn : undefined) || l?.en || undefined;

/**
 * Bangla for a spec label that has no Bangla text of its own (attribute definitions without
 * `label.bn`, and the English-keyed `key_specs`): the glossary terms in `specLabels`, keyed by the
 * English label ("Bitrate (estimate)" -> bitrate_estimate). Unknown labels stay English.
 */
const SPEC_LABELS_BN: Record<string, string> = bn.specLabels;
const specLabelKey = (en: string) =>
  en
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
const specLabel = (en: string, locale: Locale) =>
  (locale === "bn" && SPEC_LABELS_BN[specLabelKey(en)]) || en;

// How a raw enum value's words print when the option has no label (acronyms as in the glossary).
const ENUM_WORDS: Record<string, string> = {
  ip: "IP",
  hd: "HD",
  poe: "PoE",
  nvr: "NVR",
  dvr: "DVR",
  xvr: "XVR",
  ptz: "PTZ",
  ac: "AC",
  dc: "DC",
  wifi: "Wi-Fi",
};

/** Display case for a raw enum value: "ip" -> "IP", "hd_analog" -> "HD analog". */
export function enumDisplay(value: string): string {
  if (!/^[a-z0-9]+(_[a-z0-9]+)*$/.test(value)) return value;
  const text = value
    .split("_")
    .map((w) => ENUM_WORDS[w] ?? w)
    .join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function attributeRows(p: ProductDetailRecord, locale: Locale): SpecRow[] {
  return (p.attribute_values ?? []).flatMap((v): SpecRow[] => {
    const a = v.attribute;
    if (!a) return [];
    const label = (locale === "bn" && a.label?.bn) || specLabel(a.label?.en || a.key, locale);
    if (typeof v.value_bool === "boolean") return [{ label, value: null, bool: v.value_bool }];
    const isEnum = a.type === "enum" || a.type === "enum_multi" || Boolean(a.options);
    // enum values print with their option label ("hd_analog" -> "HD analog"); a value without one
    // prints in display case, never as the raw key (issue 763).
    const named = (value: string) =>
      localLabel(a.options?.find((o) => o.value === value)?.label, locale) ||
      (isEnum ? enumDisplay(value) : value);
    const raw = v.value_list?.length
      ? v.value_list.map(named).join(", ")
      : v.value_number !== null && v.value_number !== undefined && v.value_number !== ""
        ? String(Number(v.value_number))
        : str(v.value_text) && named(str(v.value_text)!);
    if (!raw) return [];
    return [{ label, value: a.unit ? `${raw} ${a.unit}` : raw }];
  });
}

/**
 * Spec table rows: typed attributes first (label in `locale`), then the display-only `key_specs`
 * whose label is not already listed. Product values stay English (HANDOFF §2); labels are UI, so
 * on /bn they are Bangla wherever the attribute or the glossary has the term.
 */
export function specRows(p: ProductDetailRecord, locale: Locale): SpecRow[] {
  const rows = attributeRows(p, locale);
  const seen = new Set(
    (p.attribute_values ?? []).flatMap((v) =>
      [v.attribute?.label?.en, v.attribute?.key].filter(Boolean).map((s) => s!.toLowerCase()),
    ),
  );
  const keySpecs = p.metadata?.key_specs;
  if (keySpecs && typeof keySpecs === "object") {
    for (const [label, value] of Object.entries(keySpecs as Record<string, unknown>)) {
      if (seen.has(label.toLowerCase())) continue;
      if (typeof value === "string" || typeof value === "number") {
        rows.push({ label: specLabel(label, locale), value: String(value) });
      }
    }
  }
  return rows;
}

/** `metadata.key_specs` as text: label -> value, text and number values only. */
export function keySpecs(p: Pick<ProductRecord, "metadata">): Record<string, string> {
  const raw = p.metadata?.key_specs;
  if (!raw || typeof raw !== "object") return {};
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>)
      .filter(([, v]) => (typeof v === "string" && v.trim()) || typeof v === "number")
      .map(([k, v]) => [k, String(v).trim()]),
  );
}

/**
 * What two products really share, for the reason line under a similar product (S-02 235:10532):
 * the key specs that both have with the same value, in the first product's order. A plain "Yes"
 * prints as its label ("PoE"), a bare number with its label ("Channels 8"), anything else as the
 * value ("2MP"). "No" is not a reason. Nothing shared = an empty list, and no line is shown.
 */
export function sharedSpecs(
  a: Record<string, string>,
  b: Record<string, string>,
  limit: number,
): string[] {
  const same = (x: string, y: string | undefined) => x.toLowerCase() === y?.toLowerCase();
  return Object.entries(a)
    .filter(([label, value]) => same(value, b[label]) && !same(value, "no"))
    .map(([label, value]) =>
      same(value, "yes") ? label : /^[\d.]+$/.test(value) ? `${label} ${value}` : value,
    )
    .slice(0, limit);
}

/**
 * The green line under a similar product, or null when the two share nothing: "Same brand" when
 * the brand is the same, then the shared key specs ("Same brand · 2MP"); without the brand,
 * "Same 2MP · 2.8 mm". `text` carries the two translated phrases.
 */
export function similarReason(
  self: Pick<ProductDetail, "brand" | "keySpecs">,
  other: Pick<ProductRecord, "brand" | "metadata">,
  limit: number,
  text: { sameBrand: string; sameSpecs: (specs: string) => string },
): string | null {
  const specs = sharedSpecs(self.keySpecs, keySpecs(other), limit);
  if (self.brand && other.brand?.handle === self.brand.handle) {
    return [text.sameBrand, ...specs].join(" · ");
  }
  return specs.length ? text.sameSpecs(specs.join(" · ")) : null;
}

export function toProductDetail(p: ProductDetailRecord, locale: Locale): ProductDetail {
  const card = toCardProduct(p);
  const meta = p.metadata ?? {};
  const variant = p.variants?.[0];
  const cardAmount = variant?.price_info?.card_amount;
  // The gallery shows the product's images. `thumbnail` is the card's small copy of the first
  // one (the loader stores its smallest JPEG there), never an extra photo: it is used only when
  // the product has no images.
  const urls = [...new Set((p.images ?? []).map((i) => i.url))];
  const images = !card.image ? [] : urls.length ? urls : [card.image];
  const warranty = typeof meta.warranty === "number" && meta.warranty > 0 ? meta.warranty : null;
  const seo = seoOverrides(p.metadata, locale);
  return {
    id: p.id,
    handle: p.handle,
    path: card.path,
    title: p.title,
    description: str(p.description),
    brand: p.brand ?? null,
    model: str(meta.model_number),
    sku: str(variant?.sku),
    mpn: str(meta.mpn),
    warrantyMonths: warranty,
    images,
    features: Array.isArray(meta.features)
      ? meta.features.filter((f) => typeof f === "string")
      : [],
    specs: specRows(p, locale),
    keySpecs: keySpecs(p),
    variantId: variant?.id ?? null,
    price: card.price,
    ...(card.price !== null && typeof cardAmount === "number" && cardAmount > card.price
      ? { card: cardAmount }
      : {}),
    ...(card.compareAt ? { compareAt: card.compareAt } : {}),
    stock: card.stock,
    ...(card.quantity !== undefined ? { quantity: card.quantity } : {}),
    perMetre: card.perMetre,
    discontinued: meta.manufacturer_discontinued === true,
    noindex: productNoindex(p),
    categoryIds: (p.categories ?? []).map((c) => c.id),
    ...(seo.title ? { seoTitle: seo.title } : {}),
    ...(seo.description ? { seoDescription: seo.description } : {}),
    ...(seo.ogImage ? { ogImage: seo.ogImage } : {}),
  };
}

/**
 * Similar products for the page (#184): same category, in stock only, never this product; the
 * closest in price first. Out-of-stock products are never suggested.
 */
/**
 * Whether the buy box shows quantity + Add to cart: a price (not call for price), a variant, and
 * not out of stock. Stock comes only from `stock_state`, never from a unit count.
 */
export function canAddToCart(p: Pick<ProductDetail, "price" | "variantId" | "stock">): boolean {
  return p.price !== null && p.variantId !== null && p.stock !== "out_of_stock";
}

export function similarInStock(
  list: readonly CardProduct[],
  self: { id: string; price: number | null },
  limit: number,
): CardProduct[] {
  const distance = (c: CardProduct) =>
    self.price === null || c.price === null
      ? Number.MAX_SAFE_INTEGER
      : Math.abs(c.price - self.price);
  return list
    .filter((c) => c.id !== self.id && c.stock !== "out_of_stock")
    .sort((a, b) => distance(a) - distance(b))
    .slice(0, limit);
}

/**
 * schema.org availability for the Offer (technical-seo-spec §4). Low stock is still InStock; a
 * discontinued model that has sold out is Discontinued.
 */
export function availability(stock: StockState, discontinued = false): string {
  if (stock !== "out_of_stock") return "https://schema.org/InStock";
  return discontinued ? "https://schema.org/Discontinued" : "https://schema.org/OutOfStock";
}

/**
 * Product + Offer JSON-LD, or null for call for price: with no price there is no Offer, and a
 * Product without offers, review or aggregateRating is an error in Google's Rich Results Test
 * (lead, 3 Dec). No aggregateRating: there are no verified reviews at launch.
 */
export function productJsonLd(
  p: ProductDetail,
  { url, imageBase, seller }: { url: string; imageBase: string; seller: string },
) {
  if (p.price === null) return null;
  const abs = (src: string) => (/^https?:\/\//.test(src) ? src : imageBase + src);
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: p.title,
    url,
    ...(p.images.length ? { image: p.images.map(abs) } : {}),
    ...(p.description ? { description: p.description } : {}),
    ...(p.sku ? { sku: p.sku } : {}),
    ...(p.mpn || p.model ? { mpn: p.mpn ?? p.model } : {}),
    ...(p.brand ? { brand: { "@type": "Brand", name: p.brand.name } } : {}),
    offers: {
      "@type": "Offer",
      url,
      price: p.price,
      priceCurrency: "BDT",
      // Unknown stock (no stock_state): no availability claim.
      ...(p.stock ? { availability: availability(p.stock, p.discontinued) } : {}),
      itemCondition: "https://schema.org/NewCondition",
      seller: { "@type": "Organization", name: seller },
    },
  };
}

/** Page title text: "{Brand} {Model}" when the model is known, else the product title. */
export function seoName(p: ProductDetail): string {
  if (!p.model) return p.title;
  return p.brand && !p.model.toLowerCase().startsWith(p.brand.name.toLowerCase())
    ? `${p.brand.name} ${p.model}`
    : p.model;
}
