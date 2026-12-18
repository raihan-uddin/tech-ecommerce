import {
  campaignPageSchema,
  campaignState,
  lastDhakaDay,
  type CampaignPage,
} from "@technova/clients/campaign-pages";
import type { Locale } from "next-intl";
import { localeUrl } from "../../i18n/alternates.ts";
import { inStockFirst, type CardProduct } from "./products.ts";

// Campaign pages and the offers hub (issues 242-244): pure rules, no server-only imports, so unit
// tests run directly. The campaigns come from admin (`campaign_pages` in
// GET /store/settings/storefront); the dates decide what a page shows.

export type Campaign = CampaignPage;

/** The page of a campaign: /campaign/{slug} (competitor-analysis §3.9). */
export const campaignPath = (slug: string) => `/campaign/${slug}`;

/** Products shown on a campaign page at most (hand-picked first, then the category's). */
export const CAMPAIGN_PRODUCTS_MAX = 48;

/** The published campaigns in the setting; an entry the schema refuses is skipped, not fatal. */
export function toCampaigns(raw: unknown): Campaign[] {
  const list = (raw as { campaigns?: unknown } | null | undefined)?.campaigns;
  if (!Array.isArray(list)) return [];
  return list.flatMap((c) => {
    const r = campaignPageSchema.safeParse(c);
    return r.success && r.data.enabled ? [r.data] : [];
  });
}

/** Running now, the one ending first first (the offers hub's banner). */
export function liveCampaigns(list: readonly Campaign[], now: number): Campaign[] {
  return list
    .filter((c) => campaignState(c, now) === "live")
    .sort((a, b) => Date.parse(a.endsAt) - Date.parse(b.endsAt));
}

/** A campaign's text in `locale` only: an intro or terms missing in Bangla is not shown on /bn. */
export function ownText(t: { en?: string; bn?: string } | undefined, locale: Locale) {
  return t?.[locale]?.trim() || undefined;
}

/**
 * The page's products: the hand-picked ones in their order, then the category's, in stock first,
 * each once, at most CAMPAIGN_PRODUCTS_MAX.
 */
export function campaignProducts(
  picked: readonly CardProduct[],
  fromCategory: readonly CardProduct[],
): CardProduct[] {
  const seen = new Set(picked.map((p) => p.id));
  return [...picked, ...inStockFirst(fromCategory.filter((p) => !seen.has(p.id)))].slice(
    0,
    CAMPAIGN_PRODUCTS_MAX,
  );
}

/** A real sale: the shopper pays less than the product's own price now (a sale price list). */
export const onSale = (p: CardProduct) =>
  p.price !== null && p.compareAt !== undefined && p.compareAt > p.price;

/**
 * ItemList of the page's priced products, each a Product with its Offer (Google's product
 * carousel shape). `priceValidUntil` = the campaign's last day, only while the campaign is live
 * and only on a product with a real sale price: a normal price has no end date to claim.
 */
export function campaignItemListJsonLd(
  campaign: Pick<Campaign, "startsAt" | "endsAt">,
  products: readonly CardProduct[],
  locale: Locale,
  origin: string,
  now: number,
) {
  const live = campaignState(campaign, now) === "live";
  const priced = products.filter((p) => p.price !== null);
  const availability = (p: CardProduct) =>
    p.stock === "out_of_stock"
      ? "https://schema.org/OutOfStock"
      : p.stock
        ? "https://schema.org/InStock"
        : undefined;
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    numberOfItems: priced.length,
    itemListElement: priced.map((p, i) => {
      const url = localeUrl(p.path, locale, origin);
      const stock = availability(p);
      return {
        "@type": "ListItem",
        position: i + 1,
        item: {
          "@type": "Product",
          name: p.title,
          url,
          ...(p.image ? { image: /^https?:\/\//.test(p.image) ? p.image : origin + p.image } : {}),
          offers: {
            "@type": "Offer",
            url,
            price: p.price,
            priceCurrency: "BDT",
            ...(stock ? { availability: stock } : {}),
            ...(live && onSale(p) ? { priceValidUntil: lastDhakaDay(campaign.endsAt) } : {}),
          },
        },
      };
    }),
  };
}

/**
 * A campaign day as shoppers in Bangladesh read it ("20 January", with `year` "20 January
 * 2027"), Dhaka time, Latin digits on both locales. `exclusiveEnd`: an end at midnight is shown
 * as the day before (the last day of the campaign).
 */
export function campaignDay(
  iso: string,
  locale: Locale,
  { year = false, exclusiveEnd = false }: { year?: boolean; exclusiveEnd?: boolean } = {},
): string {
  return new Intl.DateTimeFormat(locale === "bn" ? "bn-BD-u-nu-latn" : "en-GB", {
    day: "numeric",
    month: "long",
    ...(year ? { year: "numeric" } : {}),
    timeZone: "Asia/Dhaka",
  }).format(new Date(Date.parse(iso) - (exclusiveEnd ? 1 : 0)));
}

/**
 * Seconds until the campaign's next start or end, for the product read's cache life, so the
 * page is rebuilt when its state changes; undefined once it has ended (nothing changes then).
 */
export function secondsToNextChange(
  c: Pick<Campaign, "startsAt" | "endsAt">,
  now: number,
): number | undefined {
  const next = [Date.parse(c.startsAt), Date.parse(c.endsAt)].find((t) => t > now);
  return next === undefined ? undefined : Math.max(1, Math.ceil((next - now) / 1000));
}

/** What the Deals-first sale bar shows (home layout C, Figma 140:4610, issue 362). */
export interface SaleBarOffer {
  /** The running campaign's title, or null for the flash deal or a coupon alone. */
  title: Campaign["title"] | null;
  /** End of the campaign or deal, for the countdown; null when only a coupon runs. */
  endsAt: string | null;
  /** Where the bar links: the campaign's page, the deals page or the offers hub. */
  path: string;
  /** A public coupon code to mention ("Use code …"), if one runs; its end, or null if open. */
  coupon: {
    code: string;
    type: "fixed" | "percentage";
    value: number;
    endsAt: string | null;
  } | null;
  /**
   * When what the bar says stops being true: the earliest end of the offer and the coupon, or
   * null when nothing ends. The cached page expires then, and the browser hides the bar at the
   * offer's end (or the coupon's, for a coupon alone).
   */
  expiresAt: string | null;
}

/** A coupon as the offers hub lists it (`Coupon` in coupons.ts). */
type BarCoupon = {
  code: string;
  type: "fixed" | "percentage";
  value: number;
  selectedProducts: boolean;
  minimum: number | null;
  endsAt: string | null;
};

/**
 * The sale bar from what really runs (no invented offers): the live campaign ending first, else
 * the live flash deal; a coupon alone links to the offers hub. The bar has room for "Use code X —
 * ৳Y off" only, so it names only a coupon without conditions (no minimum order, every product);
 * the offers hub lists the others with their terms. Nothing running: no bar.
 */
export function pickSaleBar(input: {
  campaigns: readonly Campaign[];
  deal: { ends_at: string; products: unknown[] } | null | undefined;
  coupons: readonly BarCoupon[];
  now: number;
}): SaleBarOffer | null {
  const plain = input.coupons.find(
    (c) => !c.selectedProducts && !c.minimum && (!c.endsAt || Date.parse(c.endsAt) > input.now),
  );
  const coupon = plain
    ? { code: plain.code, type: plain.type, value: plain.value, endsAt: plain.endsAt }
    : null;
  const offer = (endsAt: string | null, path: string, title: Campaign["title"] | null) => {
    const ends = [endsAt, coupon?.endsAt].filter((e): e is string => !!e);
    const expiresAt = ends.length
      ? ends.reduce((a, b) => (Date.parse(a) <= Date.parse(b) ? a : b))
      : null;
    return { title, endsAt, path, coupon, expiresAt };
  };
  const [campaign] = liveCampaigns(input.campaigns, input.now);
  if (campaign) return offer(campaign.endsAt, campaignPath(campaign.slug), campaign.title);
  const deal = input.deal;
  if (deal && Date.parse(deal.ends_at) > input.now && deal.products.length > 0) {
    return offer(deal.ends_at, "/deals", null);
  }
  return coupon ? offer(null, "/offers", null) : null;
}
