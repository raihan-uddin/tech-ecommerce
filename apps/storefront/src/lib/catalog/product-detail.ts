import { reviewJsonLd, type ReviewPage } from "../reviews.ts";
import type { StockState } from "@technova/ui";
import { canonicalPath, MPN_MAX, validGtin } from "@technova/clients/content-rules";
import type { Locale } from "next-intl";
import bn from "../../../messages/bn.json" with { type: "json" };
import { withOverrides } from "../../i18n/message-overrides.ts";
import { seoOverrides } from "../seo-metadata.ts";
import { href } from "./categories.ts";
import { productContent, type ProductContent } from "./product-content.ts";
import {
  isRedirectedToSuccessor,
  productNoindex,
  productStock,
  toCardProduct,
  type ApiStockState,
  type CardProduct,
  type ProductRecord,
} from "./products.ts";
import { saleRule } from "./sale-unit.ts";
import {
  optionGroups,
  variantOptions,
  type OptionGroup,
  type OptionRecords,
  type VariantChoice,
} from "./variants.ts";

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
          /** Number attributes: which way wins on "X vs Y" pages (issue 194). */
          better?: string | null;
          type?: string | null;
          /** enum / enum_multi: the allowed values with their labels (#712 store allowlist). */
          options?: { value: string; label?: { en?: string; bn?: string } | null }[] | null;
          /** Spec table group (issue 1500): header rows on the desktop product page. */
          spec_group?: {
            key: string;
            label?: { en?: string; bn?: string } | null;
            rank: number;
          } | null;
        } | null;
      }[]
    | null;
  variants?:
    | (NonNullable<ProductRecord["variants"]>[number] & {
        id: string;
        sku?: string | null;
        price_info?: { call_for_price?: boolean | null; card_amount?: number | null } | null;
        /** Option values (`*variants.options`), stock of this variant (backend, issue 182). */
        options?: { option_id?: string | null; value: string }[] | null;
        stock_state?: ApiStockState | null;
        low_stock_qty?: number | null;
        expected_date?: string | null;
        /** Photos of this variant only (`*variants.images`); none = the product's photos. */
        images?: { url: string }[] | null;
      })[]
    | null;
  /** Product options with their values (`*options`, `*options.values`). */
  options?: OptionRecords["options"];
}

/** One spec row; `value` is null for a yes/no attribute (the page prints Yes / No). */
export interface SpecRow {
  label: string;
  value: string | null;
  bool?: boolean;
  /** A number attribute's value and its rule ("X vs Y" winner, issue 194). */
  number?: number;
  better?: "higher" | "lower";
  /** The spec table group (issue 1500): label in the page locale. No group = no header row. */
  group?: { key: string; label: string; rank: number };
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
  /** `metadata.gtin` when it is a valid GTIN (check digit included; issue 304). */
  gtin: string | null;
  /** `metadata.canonical_url`: the page's canonical points at this path instead (issue 304). */
  canonicalPath: string | null;
  /** `metadata.merchant_feed` is false: left out of the Google and Meta feeds (issue 304). */
  merchantFeedOff: boolean;
  /** Warranty in months (ERP value), when set. */
  warrantyMonths: number | null;
  /** Product photos; empty when the product has no photo yet (`needs_photo`). */
  images: string[];
  features: string[];
  specs: SpecRow[];
  /** `metadata.key_specs` as text (English): compared with similar products (`sharedSpecs`). */
  keySpecs: Record<string, string>;
  /** The shop's own notes for the content cards (issue 904); empty when not written. */
  content: ProductContent;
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
  /** `YYYY-MM-DD` while out of stock with a restock expected (issue 319); see `isExpected`. */
  expectedDate?: string;
  /** Sold by the metre (issue 840): the price is per metre and the quantity is in metres. */
  perMetre: boolean;
  /** The least a cart line can hold, and what the stepper adds per press (1 for a piece). */
  minQuantity: number;
  quantityStep: number;
  /**
   * The maker stopped this model (`metadata.manufacturer_discontinued`, issue 314): sold while
   * stock lasts, then no "Notify me" because it is not restocked.
   */
  discontinued: boolean;
  /** Optional replacement product id (`metadata.successor_id`, issue 179). */
  successorId: string | null;
  /** Permanently redirect visitors to the successor (`metadata.redirect_to_successor`, issue 179). */
  redirectToSuccessor: boolean;
  noindex: boolean;
  categoryIds: string[];
  /** Per-entity SEO overrides from Medusa metadata (issue 852 / #262). */
  seoTitle?: string;
  seoDescription?: string;
  ogImage?: string;
  /** The options to choose from; empty unless the product has several variants. */
  options: OptionGroup[];
  /** Every variant's own buy box fields; empty unless the product has several variants. */
  variants: VariantDetail[];
}

/** What differs between the variants of one product (issue 849). */
export interface VariantDetail
  extends
    VariantChoice,
    Pick<
      ProductDetail,
      "sku" | "price" | "stock" | "images" | "perMetre" | "minQuantity" | "quantityStep"
    > {
  card?: number;
  compareAt?: number;
  quantity?: number;
  expectedDate?: string;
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
const SPEC_LABELS_BN: Record<string, string> = withOverrides("bn", bn).specLabels;
const specLabelKey = (en: string) =>
  en
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
const specLabel = (en: string, locale: Locale) =>
  (locale === "bn" && SPEC_LABELS_BN[specLabelKey(en)]) || en;

/**
 * An attribute's name, the same word in the spec table, the comparison and the filters (issue
 * 1818): its Bangla label; without one, never typed or removed by staff, the glossary's word for
 * the English name; else the English name.
 */
export const attributeName = (
  a: { key: string; label?: { en?: string; bn?: string } | null },
  locale: Locale,
) => (locale === "bn" && a.label?.bn) || specLabel(a.label?.en || a.key, locale);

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

/**
 * Attributes kept off product pages (issue 606): what a lock does in a power cut, until the shop's
 * owner has approved the wording, and `door_part`, which only the Security builder reads.
 */
const NOT_SHOWN = new Set(["lock_fail_mode", "door_part"]);

function attributeRows(p: ProductDetailRecord, locale: Locale): SpecRow[] {
  return (p.attribute_values ?? []).flatMap((v): SpecRow[] => {
    const a = v.attribute;
    if (!a || NOT_SHOWN.has(a.key)) return [];
    const g = a.spec_group;
    const group = g?.key
      ? { group: { key: g.key, label: localLabel(g.label, locale) || g.key, rank: g.rank } }
      : {};
    const label = attributeName(a, locale);
    if (typeof v.value_bool === "boolean") {
      return [{ label, value: null, bool: v.value_bool, ...group }];
    }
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
    const row: SpecRow = { label, value: a.unit ? `${raw} ${a.unit}` : raw, ...group };
    // A number with a rule can win its row on an "X vs Y" page (issue 194).
    const n = Number(v.value_number);
    if (
      a.type === "number" &&
      (a.better === "higher" || a.better === "lower") &&
      v.value_number !== null &&
      v.value_number !== undefined &&
      v.value_number !== "" &&
      Number.isFinite(n)
    ) {
      row.number = n;
      row.better = a.better;
    }
    return [row];
  });
}

/**
 * Spec table groups (issue 1500): grouped rows first, by group rank (ties: the group seen first),
 * each group's rows in their own order; then the ungrouped rows. A group's label and rank come
 * from the first row of that group, so two attributes that disagree still make one group.
 * No group at all = the rows as they came.
 */
export function groupedRows(rows: SpecRow[]): SpecRow[] {
  const groups = new Map<string, NonNullable<SpecRow["group"]>>();
  for (const r of rows) {
    if (r.group && !groups.has(r.group.key)) {
      const rank = Number.isFinite(r.group.rank) ? r.group.rank : Number.MAX_SAFE_INTEGER;
      groups.set(r.group.key, { ...r.group, rank });
    }
  }
  if (!groups.size) return rows;
  const seen = [...groups.keys()];
  const grouped = rows
    .filter((r) => r.group)
    .map((r) => ({ ...r, group: groups.get(r.group!.key)! }))
    .sort(
      (x, y) =>
        x.group.rank - y.group.rank || seen.indexOf(x.group.key) - seen.indexOf(y.group.key),
    );
  return [...grouped, ...rows.filter((r) => !r.group)];
}

/**
 * The header row before spec row `i` (issue 1500), or null for none: a group's label where that
 * group starts, and `other` before the first ungrouped row once the product has any group, so
 * ungrouped attributes and key specs do not read as part of the last group. A product with no
 * group has no headers at all.
 */
export function specHeader(rows: readonly SpecRow[], i: number, other: string): string | null {
  if (!rows.some((r) => r.group)) return null;
  const key = rows[i]?.group?.key ?? null;
  if (i > 0 && (rows[i - 1]!.group?.key ?? null) === key) return null;
  return rows[i]?.group?.label ?? other;
}

/**
 * Spec table rows: typed attributes first (label in `locale`; in their spec table groups, issue
 * 1500), then the display-only `key_specs` whose label is not already listed (never grouped).
 * Product values stay English (HANDOFF §2); labels are UI, so on /bn they are Bangla wherever
 * the attribute or the glossary has the term.
 */
export function specRows(p: ProductDetailRecord, locale: Locale): SpecRow[] {
  const rows = groupedRows(attributeRows(p, locale));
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

type VariantRecord = NonNullable<ProductDetailRecord["variants"]>[number];

/** One variant's price, stock, SKU and photos (`photos`: the product's, used when it has none). */
function toVariantDetail(
  v: VariantRecord,
  photos: string[],
  metadata: ProductRecord["metadata"],
): VariantDetail {
  const rule = saleRule(v.sale_unit, metadata);
  const amount = v.calculated_price?.calculated_amount;
  const price = v.price_info?.call_for_price === true || typeof amount !== "number" ? null : amount;
  const original = v.calculated_price?.original_amount;
  const cardAmount = v.price_info?.card_amount;
  const { stock, quantity, expectedDate } = productStock(v);
  const own = [...new Set((v.images ?? []).map((i) => i.url))];
  return {
    id: v.id,
    options: variantOptions(v),
    outOfStock: stock === "out_of_stock",
    sku: str(v.sku),
    price,
    ...(price !== null && typeof cardAmount === "number" && cardAmount > price
      ? { card: cardAmount }
      : {}),
    ...(price !== null && original && original > price ? { compareAt: original } : {}),
    stock,
    ...(quantity !== undefined ? { quantity } : {}),
    ...(expectedDate ? { expectedDate } : {}),
    perMetre: rule.perMetre,
    minQuantity: rule.min,
    quantityStep: rule.step,
    // A product without a photo (`needs_photo`) shows the placeholder for every variant.
    images: photos.length && own.length ? own : photos,
  };
}

/** The product as the page shows it with `v` chosen: the variant's fields over the product's. */
export function withVariant(p: ProductDetail, v: VariantDetail): ProductDetail {
  const { id, sku, price, stock, images, perMetre, minQuantity, quantityStep } = v;
  const next: ProductDetail = {
    ...p,
    variantId: id,
    sku,
    price,
    stock,
    images,
    perMetre,
    minQuantity,
    quantityStep,
  };
  // A variant without a card price, former price, count or restock date must not keep another's.
  for (const key of ["card", "compareAt", "quantity"] as const) {
    if (v[key] === undefined) delete next[key];
    else next[key] = v[key];
  }
  if (v.expectedDate === undefined) delete next.expectedDate;
  else next.expectedDate = v.expectedDate;
  return next;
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
  const many = (p.variants?.length ?? 0) > 1;
  return {
    id: p.id,
    handle: p.handle,
    path: card.path,
    title: p.title,
    description: str(p.description),
    brand: p.brand ?? null,
    model: str(meta.model_number),
    sku: str(variant?.sku),
    mpn: ((m) => (m && m.length <= MPN_MAX ? m : null))(str(meta.mpn)),
    gtin: validGtin(meta.gtin),
    canonicalPath: canonicalPath(meta.canonical_url) ?? null,
    merchantFeedOff: meta.merchant_feed === false,
    warrantyMonths: warranty,
    images,
    features: Array.isArray(meta.features)
      ? meta.features.filter((f) => typeof f === "string")
      : [],
    specs: specRows(p, locale),
    keySpecs: keySpecs(p),
    content: productContent(meta, locale),
    variantId: variant?.id ?? null,
    price: card.price,
    ...(card.price !== null && typeof cardAmount === "number" && cardAmount > card.price
      ? { card: cardAmount }
      : {}),
    ...(card.compareAt ? { compareAt: card.compareAt } : {}),
    stock: card.stock,
    ...(card.quantity !== undefined ? { quantity: card.quantity } : {}),
    ...(card.expectedDate ? { expectedDate: card.expectedDate } : {}),
    perMetre: card.perMetre,
    minQuantity: card.minQuantity ?? 1,
    quantityStep: card.quantityStep ?? 1,
    discontinued: meta.manufacturer_discontinued === true,
    successorId: str(meta.successor_id),
    redirectToSuccessor: isRedirectedToSuccessor(p),
    noindex: productNoindex(p),
    categoryIds: (p.categories ?? []).map((c) => c.id),
    ...(seo.title ? { seoTitle: seo.title } : {}),
    ...(seo.description ? { seoDescription: seo.description } : {}),
    ...(seo.ogImage ? { ogImage: seo.ogImage } : {}),
    // One variant: nothing to choose, and the page is the same as before (issue 849).
    options: many ? optionGroups(p) : [],
    variants: many ? p.variants!.map((v) => toVariantDetail(v, images, p.metadata)) : [],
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

export interface SuccessorRef {
  id: string;
  handle: string;
  title: string;
  redirectToSuccessor?: boolean;
}

/** A product handle that is safe to put in a link or a redirect (issue 179). */
export const SAFE_HANDLE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Target path for a discontinued product's 301/308 redirect (issue 179), or null when the page
 * should stay up. Redirects only when every condition holds: discontinued, redirect flag on, a
 * published successor exists with a safe single-segment handle, it is not this product itself,
 * and it does not itself redirect.
 */
export function successorRedirectPath(
  p: Pick<ProductDetail, "id" | "discontinued" | "successorId" | "redirectToSuccessor">,
  successor: SuccessorRef | null,
  locale: Locale,
): string | null {
  if (!p.discontinued || !p.redirectToSuccessor || !p.successorId) return null;
  if (!successor || !SAFE_HANDLE.test(successor.handle)) return null;
  if (successor.id !== p.successorId || successor.id === p.id) return null;
  if (successor.redirectToSuccessor) return null;
  return href(`/${successor.handle}`, locale);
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
 * Shipping to Bangladesh for one item (Search Console "shippingDetails", issue 1410). Google takes
 * no regions inside BD, so one rate: the outside-Dhaka fee (the higher zone, never understated),
 * else the inside one; free when the price reaches the shop's free-delivery total. Null when the
 * shop has no fee set: a rate is never made up. No delivery time: the shop publishes none.
 */
export function offerShipping(
  price: number,
  fees: { inside?: number; outside?: number; freeOver: number | null } | null | undefined,
) {
  const fee = fees?.outside ?? fees?.inside;
  if (fee === undefined) return null;
  const value =
    fees?.freeOver !== null && fees?.freeOver !== undefined && price >= fees.freeOver ? 0 : fee;
  return {
    "@type": "OfferShippingDetails",
    shippingRate: { "@type": "MonetaryAmount", value, currency: "BDT" },
    shippingDestination: { "@type": "DefinedRegion", addressCountry: "BD" },
  };
}

/**
 * The return policy (issue 1410), from the shop's return period (admin Support): a finite window
 * of that many days, or, with no period set, returns not permitted. That is what the published
 * Returns and warranty page says (no refunds; warranty repair or replacement only).
 */
export function returnPolicyJsonLd(returnDays: number | null | undefined) {
  return typeof returnDays === "number" && Number.isInteger(returnDays) && returnDays > 0
    ? {
        "@type": "MerchantReturnPolicy",
        applicableCountry: "BD",
        returnPolicyCategory: "https://schema.org/MerchantReturnFiniteReturnWindow",
        merchantReturnDays: returnDays,
      }
    : {
        "@type": "MerchantReturnPolicy",
        applicableCountry: "BD",
        returnPolicyCategory: "https://schema.org/MerchantReturnNotPermitted",
      };
}

/**
 * Product + Offer JSON-LD, or null for call for price: with no price there is no Offer, and a
 * Product without offers, review or aggregateRating is an error in Google's Rich Results Test
 * (lead, 3 Dec). No aggregateRating: there are no verified reviews at launch.
 */
export function productJsonLd(
  p: ProductDetail,
  {
    url,
    imageBase,
    seller,
    reviews,
    customer,
    delivery,
    returnDays,
  }: {
    url: string;
    imageBase: string;
    seller: string;
    /** The shop's delivery fees (storefront settings): `shippingDetails` on each Offer. */
    delivery?: { inside?: number; outside?: number; freeOver: number | null } | null;
    /** The shop's return period in days (admin Support), or null: `hasMerchantReturnPolicy`. */
    returnDays?: number | null;
    /** The approved reviews (issue 903): adds `aggregateRating` and `review` when there are any. */
    reviews?: ReviewPage;
    /** The word for a reviewer without a public name, in the page's language. */
    customer?: string;
  },
) {
  // Several variants: one Offer each with its own price, stock and SKU (issue 849). Call-for-price
  // variants have no Offer. All offers carry the product URL: `?variant` is not a page of its own.
  const variants = p.variants.filter((v) => v.price !== null);
  if (p.variants.length ? !variants.length : p.price === null) return null;
  const returns = returnPolicyJsonLd(returnDays);
  const offer = (o: Pick<ProductDetail, "price" | "stock" | "sku">, withSku: boolean) => {
    const shipping = o.price === null ? null : offerShipping(o.price, delivery);
    return {
      "@type": "Offer",
      url,
      ...(withSku && o.sku ? { sku: o.sku } : {}),
      price: o.price,
      priceCurrency: "BDT",
      // Unknown stock (no stock_state): no availability claim.
      ...(o.stock ? { availability: availability(o.stock, p.discontinued) } : {}),
      itemCondition: "https://schema.org/NewCondition",
      seller: { "@type": "Organization", name: seller },
      ...(shipping ? { shippingDetails: shipping } : {}),
      hasMerchantReturnPolicy: returns,
    };
  };
  const abs = (src: string) => (/^https?:\/\//.test(src) ? src : imageBase + src);
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: p.title,
    url,
    ...(p.images.length ? { image: p.images.map(abs) } : {}),
    ...(p.description ? { description: p.description } : {}),
    // Several variants: each Offer has its own SKU instead.
    ...(p.sku && !variants.length ? { sku: p.sku } : {}),
    ...(p.mpn || p.model ? { mpn: p.mpn ?? p.model } : {}),
    // GTIN-8/12/13/14 by its length (schema.org's gtin8 … gtin14).
    ...(p.gtin ? { [`gtin${p.gtin.length}`]: p.gtin } : {}),
    ...(p.brand ? { brand: { "@type": "Brand", name: p.brand.name } } : {}),
    offers: variants.length ? variants.map((v) => offer(v, true)) : offer(p, false),
    ...(reviews ? reviewJsonLd(reviews, customer) : {}),
  };
}

/** Page title text: "{Brand} {Model}" when the model is known, else the product title. */
export function seoName(p: ProductDetail): string {
  if (!p.model) return p.title;
  return p.brand && !p.model.toLowerCase().startsWith(p.brand.name.toLowerCase())
    ? `${p.brand.name} ${p.model}`
    : p.model;
}
