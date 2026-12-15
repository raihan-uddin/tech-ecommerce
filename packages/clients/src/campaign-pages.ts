import { z } from "zod";
import { bannerImage } from "./home-banners.ts";

/**
 * Campaign pages edited in admin (issues 242, 244): `/campaign/{slug}` landing pages for a season
 * (Ramadan, Eid …) with real products and real prices, and the offers hub that lists the live
 * ones (issue 243). Stored as the `campaign_pages` setting, like `home_banners`.
 *
 * A campaign need not have a discount: it can be a themed set of products. Nothing here claims
 * one; a sale price shows only when Medusa prices the product lower (a sale price list).
 *
 * Shared by the setting's validation (backend), the admin form and the storefront.
 */

export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const handle = z.string().regex(/^[a-z0-9-]+$/, "a handle");
const text = (max: number) =>
  z.strictObject({
    en: z.string().trim().min(1).max(max),
    bn: z.string().trim().min(1).max(max),
  });
/** Optional longer text; each language on its own (an empty one is not shown on its page). */
const optText = (max: number) =>
  z.strictObject({
    en: z.string().trim().max(max).optional(),
    bn: z.string().trim().max(max).optional(),
  });
const iso = z.iso.datetime({ offset: true });

/** Campaigns kept at once (live, upcoming and ended ones whose URL stays). */
export const CAMPAIGNS_MAX = 50;
/** Hand-picked products per campaign. */
export const PRODUCTS_MAX = 48;

export const campaignPageSchema = z
  .strictObject({
    /** `/campaign/{slug}`. Keep it after the campaign ends: the URL keeps its rankings. */
    slug: z.string().max(80).regex(SLUG, "lowercase words joined by hyphens, like eid-2027"),
    /** Off = a draft: no page (404), not on the offers hub. */
    enabled: z.boolean().default(true),
    title: text(120),
    intro: optText(400).optional(),
    /** Terms in plain text (dates, stock, how it works). */
    terms: optText(1500).optional(),
    startsAt: iso,
    endsAt: iso,
    /** Hero photo (computer, 2:1) and its phone crop; uploaded like the home banners. */
    image: bannerImage.optional(),
    imageMobile: bannerImage.optional(),
    /** Products: every product of this category (and its sub-categories) … */
    category: handle.optional(),
    /** … and/or these products by handle, shown first in this order. */
    products: z.array(handle).max(PRODUCTS_MAX).default([]),
  })
  .refine((c) => Date.parse(c.endsAt) > Date.parse(c.startsAt), {
    message: "the end must be after the start",
    path: ["endsAt"],
  })
  .refine((c) => !!c.category || c.products.length > 0, {
    message: "pick a category or at least one product",
    path: ["products"],
  });

export const campaignPagesSchema = z
  .strictObject({ campaigns: z.array(campaignPageSchema).max(CAMPAIGNS_MAX).default([]) })
  .refine((v) => new Set(v.campaigns.map((c) => c.slug)).size === v.campaigns.length, {
    message: "two campaigns have the same address (slug)",
    path: ["campaigns"],
  });

export type CampaignPage = z.output<typeof campaignPageSchema>;
export type CampaignPages = z.output<typeof campaignPagesSchema>;

export type CampaignState = "upcoming" | "live" | "ended";

/** Before its start, from the start until the end, and from the end on (the end is exclusive). */
export function campaignState(
  c: Pick<CampaignPage, "startsAt" | "endsAt">,
  now: number,
): CampaignState {
  if (now < Date.parse(c.startsAt)) return "upcoming";
  return now < Date.parse(c.endsAt) ? "live" : "ended";
}

/** Days an ended campaign stays in the sitemap; its page stays up (200, "ended" banner) after. */
export const ENDED_SITEMAP_DAYS = 30;

/**
 * Indexable: live or ended (the ended page keeps the URL's rankings for next year's campaign).
 * Not before the start: an upcoming page is noindex.
 */
export const campaignIndexable = (c: Pick<CampaignPage, "startsAt">, now: number) =>
  now >= Date.parse(c.startsAt);

/** In the sitemap while live and for ENDED_SITEMAP_DAYS after the end. */
export const campaignInSitemap = (c: Pick<CampaignPage, "startsAt" | "endsAt">, now: number) =>
  campaignIndexable(c, now) && now < Date.parse(c.endsAt) + ENDED_SITEMAP_DAYS * 86_400_000;

// Bangladesh has one time zone, UTC+6, with no daylight saving: staff enter Dhaka times.
const DHAKA_OFFSET_MS = 6 * 3_600_000;

/** ISO → the `datetime-local` value in Dhaka time ("2027-01-20T00:00"), "" for none. */
export function toDhakaLocal(iso: string | undefined): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  return Number.isNaN(t) ? "" : new Date(t + DHAKA_OFFSET_MS).toISOString().slice(0, 16);
}

/** A `datetime-local` value read as Dhaka time → ISO (UTC), undefined for none. */
export function fromDhakaLocal(value: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return undefined;
  return new Date(`${value}:00+06:00`).toISOString();
}

/**
 * The last Dhaka calendar day (YYYY-MM-DD) before an exclusive end, for schema.org
 * `priceValidUntil`: an end at midnight belongs to the day before.
 */
export function lastDhakaDay(endsAt: string): string {
  return new Date(Date.parse(endsAt) - 1 + DHAKA_OFFSET_MS).toISOString().slice(0, 10);
}
