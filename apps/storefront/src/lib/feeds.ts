import { MPN_MAX, textChars } from "@technova/clients/content-rules";
import { localeUrl } from "../i18n/alternates.ts";
import type { CategoryRecord } from "./catalog/categories.ts";
import { toProductDetail, type ProductDetailRecord } from "./catalog/product-detail.ts";

// Product feeds for Google Merchant Center and the Meta catalogue (epic 501, issues 504 and 510):
// /feeds/google.xml (RSS 2.0 with g: fields) and /feeds/meta.csv. Pure functions; the route
// fetches data. Every value comes from `toProductDetail`, the product page's own reading, so the
// feed's price and availability cannot differ from the landing page.

export const FEEDS = ["google.xml", "meta.csv"] as const;
export type FeedName = (typeof FEEDS)[number];

export interface FeedItem {
  id: string;
  title: string;
  description: string;
  link: string;
  imageLink: string;
  additionalImageLinks: string[];
  /** Regular price in BDT: the page's previous price during a sale, else its price. */
  price: number;
  /** The page's price while it shows a previous (higher) one. */
  salePrice?: number;
  inStock: boolean;
  brand?: string;
  gtin?: string;
  mpn?: string;
  /** The product has a manufacturer code, but it is too long to send as the MPN. */
  mpnTooLong?: true;
  /** Google product taxonomy id from the category's `metadata.google_product_category`. */
  googleCategory?: string;
  /** The store's breadcrumb, e.g. "CCTV Camera > IP Camera". */
  productType?: string;
  /** Key specs (`metadata.key_specs`) as name/value pairs. */
  specs: [string, string][];
}

// Google's product data specification (https://support.google.com/merchants/answer/7052112, read
// 24 Dec 2026): values must be within these limits, so longer text is cut and a longer code or
// link is left out (a cut code or link would be a wrong one).
const TITLE_MAX = 150;
const DESCRIPTION_MAX = 5000;
const EXTRA_IMAGES_MAX = 10;
const LINK_MAX = 2000;
const BRAND_MAX = 70;
const PRODUCT_TYPE_MAX = 750;
const DETAILS_MAX = 100;
const DETAIL_NAME_MAX = 140;
const DETAIL_VALUE_MAX = 1000;
/**
 * The product record a feed item is built from, without what the feed never reads. The Store API
 * answers `*categories` with whole category records (their page text, ~11 KB each) and `*images`
 * with full image rows; `feedItem` reads only category ids and image URLs. Slimmed, a page of
 * 200 products fits Next's 2 MB data cache, so the feeds stop refetching the catalogue on every
 * request (issue 1098).
 */
export function slimFeedProduct(p: ProductDetailRecord): ProductDetailRecord {
  return {
    ...p,
    ...(p.images ? { images: p.images.map(({ url }) => ({ url })) } : {}),
    ...(p.categories ? { categories: p.categories.map(({ id }) => ({ id })) } : {}),
  };
}

// Characters XML 1.0 does not allow, and stray whitespace runs.
// eslint-disable-next-line no-control-regex
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim();
/** At most `max` UTF-16 units, "…" included; never splits a Bangla cluster or an emoji. */
const cut = (s: string, max: number) => {
  if (s.length <= max) return s;
  let out = "";
  for (const char of textChars(s)) {
    if (out.length + char.length > max - 1) break;
    out += char;
  }
  return `${out.trimEnd()}…`;
};

/** The product's sub-category if it has one (the more precise), else its first category. */
function productCategory(
  p: ProductDetailRecord,
  byId: ReadonlyMap<string, CategoryRecord>,
): { own: CategoryRecord; parent?: CategoryRecord } | null {
  const own = (p.categories ?? [])
    .map((c) => byId.get(c.id))
    .filter((c): c is CategoryRecord => !!c)
    .sort((a, b) => Number(!a.parent_category_id) - Number(!b.parent_category_id))[0];
  if (!own) return null;
  const parent = own.parent_category_id ? byId.get(own.parent_category_id) : undefined;
  return { own, ...(parent ? { parent } : {}) };
}

const googleCategory = (c: CategoryRecord | undefined) => {
  const v = c?.metadata?.google_product_category;
  return typeof v === "string" || typeof v === "number" ? String(v).trim() || undefined : undefined;
};

/** Why a product is left out of both feeds. The same product is never in one and not the other. */
export const FEED_EXCLUDE_REASONS = [
  "no_photo",
  "noindex",
  "call_for_price",
  "no_price",
  "no_description",
  "unknown_stock",
  "several_variants",
  "per_metre",
  "merchant_feed_off",
  "category_handle",
] as const;
export type FeedExcludeReason = (typeof FEED_EXCLUDE_REASONS)[number];

export type FeedResult = { item: FeedItem } | { reason: FeedExcludeReason };

/**
 * One feed item per product the shop can describe honestly, or a reason: indexable (a photo and
 * checked copy, `productNoindex`), priced (not call for price), a description, a known stock
 * state, one variant sold by the piece (several variants and per-metre prices are not listed yet),
 * and a handle no category owns (that URL is the category page). Availability is the page's:
 * in or low stock is in stock, out is out of stock. The title stays the page title.
 * There is no sale end on the product page, so this does not add `sale_price_effective_date`.
 */
export function feedItem(
  p: ProductDetailRecord,
  {
    origin,
    categories,
    categoryHandles,
  }: {
    origin: string;
    categories: ReadonlyMap<string, CategoryRecord>;
    categoryHandles: ReadonlySet<string>;
  },
): FeedResult {
  const d = toProductDetail(p, "en");
  if (d.noindex) {
    // No thumbnail and "photo still needed" are noindex on the page. Say so as no photo.
    return { reason: p.metadata?.needs_photo === true || !p.thumbnail ? "no_photo" : "noindex" };
  }
  if (d.price === null) {
    const call = (p.variants ?? []).some((v) => v.price_info?.call_for_price === true);
    return { reason: call ? "call_for_price" : "no_price" };
  }
  if (!d.images.length) return { reason: "no_photo" };
  if (!d.description) return { reason: "no_description" };
  if (d.stock === null) return { reason: "unknown_stock" };
  if (d.variants.length) return { reason: "several_variants" };
  if (d.perMetre) return { reason: "per_metre" };
  // Staff kept it out of Merchant Center and Meta (issue 304).
  if (d.merchantFeedOff) return { reason: "merchant_feed_off" };
  if (categoryHandles.has(p.handle)) return { reason: "category_handle" };
  const abs = (src: string) => (/^https?:\/\//.test(src) ? src : origin + src);
  const [image, ...more] = d.images.map(abs);
  // The model number stands in for a missing MPN only while it fits the MPN limit.
  const mpn = d.mpn ?? (d.model && clean(d.model).length <= MPN_MAX ? d.model : null);
  const rawMpn = p.metadata?.mpn;
  const mpnTooLong = !mpn && !!(d.model || (typeof rawMpn === "string" && rawMpn.trim()));
  const cat = productCategory(p, categories);
  const google = googleCategory(cat?.own) ?? googleCategory(cat?.parent);
  const item: FeedItem = {
    id: p.id,
    title: cut(clean(d.title), TITLE_MAX),
    description: cut(clean(d.description), DESCRIPTION_MAX),
    link: localeUrl(d.path, "en", origin),
    imageLink: image!,
    additionalImageLinks: more.filter((u) => u.length <= LINK_MAX).slice(0, EXTRA_IMAGES_MAX),
    price: d.compareAt ?? d.price,
    ...(d.compareAt ? { salePrice: d.price } : {}),
    inStock: d.stock !== "out_of_stock",
    ...(d.brand ? { brand: cut(clean(d.brand.name), BRAND_MAX) } : {}),
    // Only a GTIN with a correct check digit (issue 304); Merchant Center refuses a wrong one.
    ...(d.gtin ? { gtin: d.gtin } : {}),
    ...(mpn ? { mpn: clean(mpn) } : {}),
    ...(mpnTooLong ? { mpnTooLong } : {}),
    ...(google ? { googleCategory: google } : {}),
    ...(cat
      ? {
          productType: cut(
            [cat.parent?.name, cat.own.name]
              .filter(Boolean)
              .map((n) => clean(n!))
              .join(" > "),
            PRODUCT_TYPE_MAX,
          ),
        }
      : {}),
    specs: Object.entries(d.keySpecs)
      .map(([k, v]): [string, string] => [clean(k), cut(clean(v), DETAIL_VALUE_MAX)])
      .filter(([k, v]) => k && v && k.length <= DETAIL_NAME_MAX)
      .slice(0, DETAILS_MAX),
  };
  return { item };
}

const zoneFee = (n: number | undefined): n is number =>
  typeof n === "number" && Number.isFinite(n) && n >= 0;

/**
 * Inside and outside Dhaka, or null when either fee is missing or not a real fee.
 * 0 is a real fee (free). Nothing is invented, and a cart-total free-delivery threshold
 * is not a zone fee.
 */
export function feedShipping(
  fees: { inside?: number; outside?: number } | undefined,
): { inside: number; outside: number } | null {
  if (!zoneFee(fees?.inside) || !zoneFee(fees?.outside)) return null;
  return { inside: fees.inside, outside: fees.outside };
}

export type FeedSummary = {
  items: FeedItem[];
  included: number;
  excluded: Record<FeedExcludeReason, number>;
  shipping: "shown" | "missing";
  inside: number | null;
  outside: number | null;
};

/** The items both feeds list, and how many products each reason left out. */
export function summarizeFeed(
  products: readonly ProductDetailRecord[],
  ctx: {
    origin: string;
    categories: ReadonlyMap<string, CategoryRecord>;
    categoryHandles: ReadonlySet<string>;
  },
  shipping: { inside: number; outside: number } | null,
): FeedSummary {
  const excluded = Object.fromEntries(FEED_EXCLUDE_REASONS.map((r) => [r, 0])) as Record<
    FeedExcludeReason,
    number
  >;
  const items: FeedItem[] = [];
  for (const product of products) {
    const result = feedItem(product, ctx);
    if ("reason" in result) excluded[result.reason] += 1;
    else items.push(result.item);
  }
  return {
    items,
    included: items.length,
    excluded,
    shipping: shipping ? "shown" : "missing",
    inside: shipping?.inside ?? null,
    outside: shipping?.outside ?? null,
  };
}

const money = (n: number) => `${n.toFixed(2)} BDT`;

const escapeXml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => `&${{ "&": "amp", "<": "lt", ">": "gt", '"': "quot", "'": "apos" }[c]};`,
  );
const g = (name: string, value: string) => `<g:${name}>${escapeXml(value)}</g:${name}>`;

const shippingXml = (shipping: { inside: number; outside: number } | null | undefined) =>
  shipping
    ? [
        ["Inside Dhaka", shipping.inside],
        ["Outside Dhaka", shipping.outside],
      ].map(
        ([service, price]) =>
          `<g:shipping>${g("country", "BD")}${g("service", String(service))}${g("price", money(Number(price)))}</g:shipping>`,
      )
    : [];

/**
 * Google Merchant Center product feed: RSS 2.0 with the g: namespace.
 * `shipping` is the same inside/outside Dhaka fees as checkout. Omit it when a fee is missing.
 * Sale price is the price the product page shows. No effective-date range: the page has no end.
 */
export function googleFeedXml(
  items: readonly FeedItem[],
  channel: { title: string; link: string },
  shipping?: { inside: number; outside: number } | null,
): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">',
    "<channel>",
    `<title>${escapeXml(channel.title)}</title>`,
    `<link>${escapeXml(channel.link)}</link>`,
    `<description>${escapeXml(channel.title)} products</description>`,
    ...items.map((i) =>
      [
        "<item>",
        g("id", i.id),
        g("title", i.title),
        g("description", i.description),
        g("link", i.link),
        g("image_link", i.imageLink),
        ...i.additionalImageLinks.map((u) => g("additional_image_link", u)),
        g("availability", i.inStock ? "in_stock" : "out_of_stock"),
        g("price", money(i.price)),
        ...(i.salePrice !== undefined ? [g("sale_price", money(i.salePrice))] : []),
        ...shippingXml(shipping),
        g("condition", "new"),
        ...(i.brand ? [g("brand", i.brand)] : []),
        ...(i.gtin ? [g("gtin", i.gtin)] : []),
        ...(i.mpn ? [g("mpn", i.mpn)] : []),
        // "no" only when the product has no manufacturer code, not when its code was too long to send.
        ...(!i.gtin && !i.mpn && !i.mpnTooLong ? [g("identifier_exists", "no")] : []),
        ...(i.googleCategory ? [g("google_product_category", i.googleCategory)] : []),
        ...(i.productType ? [g("product_type", i.productType)] : []),
        ...i.specs.map(
          ([name, value]) =>
            `<g:product_detail>${g("section_name", "Key specs")}${g("attribute_name", name)}${g("attribute_value", value)}</g:product_detail>`,
        ),
        "</item>",
      ].join(""),
    ),
    "</channel>",
    "</rss>",
  ].join("\n");
}

export const META_COLUMNS = [
  "id",
  "title",
  "description",
  "availability",
  "condition",
  "price",
  "sale_price",
  "link",
  "image_link",
  "additional_image_link",
  "brand",
  "gtin",
  "mpn",
  "google_product_category",
  "product_type",
] as const;

// A cell starting with = + - @ would run as a formula when the file is opened in a spreadsheet.
const csvCell = (raw: string) => {
  const s = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Meta (Facebook and Instagram) catalogue data feed: CSV with Meta's column names. */
export function metaFeedCsv(items: readonly FeedItem[]): string {
  const rows = items.map((i) => {
    const row: Record<(typeof META_COLUMNS)[number], string> = {
      id: i.id,
      title: i.title,
      description: i.description,
      availability: i.inStock ? "in stock" : "out of stock",
      condition: "new",
      price: money(i.price),
      sale_price: i.salePrice !== undefined ? money(i.salePrice) : "",
      link: i.link,
      image_link: i.imageLink,
      // Meta separates the links with commas, so a link containing one cannot be listed.
      additional_image_link: i.additionalImageLinks.filter((u) => !u.includes(",")).join(","),
      brand: i.brand ?? "",
      gtin: i.gtin ?? "",
      mpn: i.mpn ?? "",
      google_product_category: i.googleCategory ?? "",
      product_type: i.productType ?? "",
    };
    return META_COLUMNS.map((c) => csvCell(row[c])).join(",");
  });
  return [META_COLUMNS.join(","), ...rows].join("\r\n") + "\r\n";
}
