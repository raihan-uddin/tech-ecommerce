import { z } from "zod";
import {
  BOUGHT_WITH_LIMIT,
  canonicalPath,
  CATEGORY_FAQ_CAP,
  CATEGORY_NOTE_MAX,
  COMPARE_LIMIT,
  fitsChars,
  MPN_MAX,
  safeOgImage,
  SEO_DESCRIPTION_MAX,
  seriesLink,
  SEO_TITLE_MAX,
  specPdfUrl,
  frameUrl,
  productVideo,
  validGtin,
  VIEW_360_MAX,
  VIEW_360_MIN,
} from "./content-rules.ts";
import { publicStaffName } from "./staff-name.ts";

/**
 * What the admin content routes accept (issues 309, 304, 303): the metadata keys the storefront
 * reads, checked with the storefront's own read rules (`./content-rules.ts`), so nothing is saved
 * that the shop would not show. Shared by the backend (validation on save) and the admin widgets
 * (the same check before sending). No `import.meta` here: the backend's Jest loads this file.
 *
 * Every body is a patch: only the keys sent are changed. An empty string or an empty list clears
 * the key. Text is plain text; the storefront never renders it as HTML.
 */

export const CONTENT_LIMITS = {
  seo_title: SEO_TITLE_MAX,
  seo_description: SEO_DESCRIPTION_MAX,
  url: 500,
  note: CATEGORY_NOTE_MAX,
  name: 120,
  intro: 1000,
  price_list_answer: 600,
  bottom_heading: 120,
  bottom_text: 5000,
  faq_question: 200,
  faq_answer: 1500,
  faqs: CATEGORY_FAQ_CAP,
  list_items: 10,
  list_item: 200,
  summary: 600,
  product_title: 200,
  product_description: 10000,
  warranty_text: 600,
  compare_with: COMPARE_LIMIT,
  bought_with: BOUGHT_WITH_LIMIT,
  model: 120,
  mpn: MPN_MAX,
  warranty_months: 120,
  key_specs: 30,
  spec_label: 60,
  icon: 40,
  menu_group: 60,
  series: 12,
  series_label: 40,
  best_sellers: 10,
  view_360: VIEW_360_MAX,
} as const;

const L = CONTENT_LIMITS;
const HTML_TAG = /<\/?[a-z][^>]*>/i;
const noHtml = (s: string) => !HTML_TAG.test(s);

/** The schema's own messages (English). The admin widgets show staff wording for each. */
export const CONTENT_MESSAGES = {
  no_html: "plain text only, no HTML tags",
  some_key: "send at least one field",
  og_image: "an https:// link or a path on this site such as /media/photo.jpg",
  spec_pdf: "an https:// link to a .pdf file",
  video_url: "a YouTube or Vimeo link, or an uploaded .mp4 video",
  view_360_frame: "a photo uploaded to this shop (.jpg, .png, .webp or .avif)",
  view_360_count: "between 8 and 72 photos, or none",
  view_360_twice: "the same photo twice",
  twice: "the same product twice",
  both: "write both, or leave both empty",
  together: "send the heading and the text together",
  question: "write the question",
  spec_label: "a spec name of at most 60 characters, without a colon, < or > in it",
  key_specs: "too many specs",
  icon: "an icon name in small letters, such as camera or network-switch",
  required: "write this text",
  latin_digits: "use Latin digits (0-9)",
  canonical: "a path on this site such as /dahua-ipc-hfw1230s, without ? or #",
  gtin: "a GTIN of 8, 12, 13 or 14 digits with a correct check digit",
  mpn: "a letter or digit first, then letters, digits, spaces and - . / _ ( ) only",
  series_link:
    "a page of this shop such as /cctv-camera?attr_series=wizsense or /search?q=wizsense, without /bn or #",
  series_label: "write the English label",
  date: "a real date such as 2026-12-22",
  future: "a date that is not in the future",
  public_name: "a name customers may read, not an email address or a user id",
} as const;
const M = CONTENT_MESSAGES;

/**
 * At most `max` characters as a reader counts them (`fitsChars`, issue 304), reported as zod's own
 * "too big" so the admin shows its usual "Too long" text.
 */
const upTo =
  (max: number): z.core.CheckFn<string> =>
  (ctx) => {
    if (fitsChars(ctx.value, max)) return;
    ctx.issues.push({
      code: "too_big",
      origin: "string",
      maximum: max,
      inclusive: true,
      input: ctx.value,
    });
  };
/**
 * Plain text that may have line breaks. Saved in Unicode's composed form (NFC), so the same
 * Bangla word typed on two keyboards is stored and searched as one spelling. The length is
 * counted on the text as typed, which is what the admin's counter shows.
 */
const text = (max: number) =>
  z.string().trim().check(upTo(max)).refine(noHtml, M.no_html).normalize("NFC");
/** One line of plain text: runs of whitespace (line breaks too) become one space. */
const line = (max: number) =>
  z
    .string()
    .transform((s) => s.replace(/\s+/g, " ").trim())
    .pipe(z.string().check(upTo(max)).refine(noHtml, M.no_html).normalize("NFC"));
/** `{en, bn}`; either language may be empty. */
const pair = <T extends z.ZodType<string>>(t: T) => z.strictObject({ en: t, bn: t });

/** Today in Dhaka (UTC+6, no daylight saving) as `YYYY-MM-DD`. */
export const dhakaToday = () => new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);

/** A real calendar date `YYYY-MM-DD`, or "" (clears). Never later than today in Dhaka. */
const pastDate = z
  .string()
  .trim()
  .superRefine((s, ctx) => {
    if (s === "") return;
    const d = new Date(`${s}T00:00:00Z`);
    const real =
      /^\d{4}-\d{2}-\d{2}$/.test(s) &&
      !Number.isNaN(d.getTime()) &&
      d.toISOString().slice(0, 10) === s;
    if (!real) ctx.addIssue({ code: "custom", message: M.date });
    else if (s > dhakaToday()) ctx.addIssue({ code: "custom", message: M.future });
  });

const someKey = (v: object) => Object.keys(v).length > 0;

/**
 * What staff mark a product's text as (issue 303): written by this shop, or the distributor's
 * copy. A product nobody marked counts as distributor copy, and one without a description as
 * `missing` (the products overview works that out; it is never saved).
 */
export const CONTENT_STATUSES = ["unique", "distributor_copy"] as const;
export type ContentStatus = (typeof CONTENT_STATUSES)[number];

const seoFields = {
  seo_title: line(L.seo_title).optional(),
  seo_title_bn: line(L.seo_title).optional(),
  seo_description: line(L.seo_description).optional(),
  seo_description_bn: line(L.seo_description).optional(),
  og_image: z
    .string()
    .trim()
    .max(L.url)
    .refine((s) => s === "" || safeOgImage(s) !== undefined, M.og_image)
    .optional(),
};

/**
 * The maker's part number (MPN), as the Merchant and Meta feeds accept it (issue 2386): at most
 * `MPN_MAX` characters, a letter or digit first. The SEO card and the Details card share it.
 * Brackets are allowed (owner, 1 Jan 2027): real part numbers such as `DS-2CD1023G2-LIU(F)`.
 */
const mpn = line(L.mpn).refine(
  (s) => s === "" || /^[A-Za-z0-9][A-Za-z0-9 ._/()-]*$/.test(s),
  M.mpn,
);

/**
 * Product SEO overrides (`seo_title`, `seo_description`, their `_bn` twins, `og_image`) and, for
 * products only (issue 304): `canonical_url` (a path on this site), `merchant_feed` (false keeps
 * the product out of the Google and Meta feeds), `gtin` and `mpn` (JSON-LD and both feeds).
 */
export const productSeoSchema = z
  .strictObject({
    ...seoFields,
    canonical_url: z
      .string()
      .trim()
      .max(L.url)
      .refine((s) => s === "" || canonicalPath(s) !== undefined, M.canonical)
      .optional(),
    merchant_feed: z.boolean().optional(),
    gtin: z
      .string()
      .transform((s) => s.replace(/[\s-]/g, ""))
      .refine((s) => s === "" || validGtin(s) !== null, M.gtin)
      .optional(),
    mpn: mpn.optional(),
  })
  .refine(someKey, M.some_key);
export type ProductSeo = z.infer<typeof productSeoSchema>;

const item = (max: number) => line(max).pipe(z.string().min(1));
const list = z.array(item(L.list_item)).max(L.list_items);

const handles = (max: number) =>
  z
    .array(item(200))
    .max(max)
    .refine((h) => new Set(h).size === h.length, M.twice);

/**
 * The product page's content cards (`pros` … `spec_pdf`) and extras (issue 907): `compare_with`
 * and `bought_with` hold product handles; `video_url` a YouTube or Vimeo link or an uploaded
 * `.mp4` (issue 733); `view_360` the 360° view's photos in turning order. Which host may serve the
 * uploaded files is checked by the backend route (its media storage), not here.
 * Issue 303: `title_bn` and `description_bn` (the product's name and description on the Bangla
 * page; English stays the product's own title and description), `warranty_text` and
 * `warranty_text_bn` (the warranty terms in words) and `content_status` ("" clears the mark).
 */
export const productContentSchema = z
  .strictObject({
    pros: list.optional(),
    cons: list.optional(),
    best_for: list.optional(),
    in_box: list.optional(),
    summary_bn: text(L.summary).optional(),
    // The "Our take" shop note and the "Reviewed by" line (issue 1501).
    take_note: text(L.intro).optional(),
    take_note_bn: text(L.intro).optional(),
    reviewed_by: line(L.name)
      .refine((s) => s === "" || publicStaffName(s) !== null, M.public_name)
      .optional(),
    reviewed_at: pastDate.optional(),
    title_bn: line(L.product_title).optional(),
    description_bn: text(L.product_description).optional(),
    warranty_text: text(L.warranty_text).optional(),
    warranty_text_bn: text(L.warranty_text).optional(),
    content_status: z.enum(["", ...CONTENT_STATUSES]).optional(),
    compare_with: handles(L.compare_with).optional(),
    bought_with: handles(L.bought_with).optional(),
    spec_pdf: z
      .string()
      .trim()
      .max(L.url)
      .refine((s) => s === "" || specPdfUrl(s) !== null, M.spec_pdf)
      .optional(),
    video_url: z
      .string()
      .trim()
      .max(L.url)
      .refine((s) => s === "" || productVideo(s) !== null, M.video_url)
      // Saved as `https://youtu.be/<id>` or `https://vimeo.com/<id>`: the id survives the audit
      // log's query-string strip (A1) and tracking parameters (`?si=`) are dropped.
      .transform((s) => {
        const video = s === "" ? null : productVideo(s);
        if (!video) return s;
        if (video.kind === "youtube") return `https://youtu.be/${video.id}`;
        if (video.kind === "vimeo") return `https://vimeo.com/${video.id}`;
        return video.src;
      })
      .optional(),
    view_360: z
      .array(
        z
          .string()
          .trim()
          .max(L.url)
          .refine((s) => frameUrl(s) !== null, M.view_360_frame),
      )
      .refine(
        (f) => f.length === 0 || (f.length >= VIEW_360_MIN && f.length <= VIEW_360_MAX),
        M.view_360_count,
      )
      .refine((f) => new Set(f).size === f.length, M.view_360_twice)
      .optional(),
  })
  .refine(someKey, M.some_key);
export type ProductContent = z.infer<typeof productContentSchema>;

/**
 * The product facts the product page prints besides the typed specifications (issue 297): model
 * number and MPN, warranty in whole months, the key features list, the display-only `key_specs`
 * rows (spec name -> value) and `needs_photo` (true = the shop shows its "no photo yet" picture
 * instead of the product's photo). `warranty: ""` and `key_specs: {}` clear the key.
 * Also `featured` (issue 1118): true = the product comes first in the home page's "Featured" row.
 */
export const productDetailsSchema = z
  .strictObject({
    model_number: line(L.model).optional(),
    mpn: mpn.optional(),
    warranty: z.union([z.literal(""), z.number().int().min(1).max(L.warranty_months)]).optional(),
    features: list.optional(),
    key_specs: z
      .record(z.string(), item(L.list_item))
      .superRefine((specs, ctx) => {
        const names = Object.keys(specs);
        if (names.length > L.key_specs) ctx.addIssue({ code: "custom", message: M.key_specs });
        for (const k of names) {
          if (!k || k.length > L.spec_label || k !== k.trim() || /[:\n<>]/.test(k)) {
            ctx.addIssue({ code: "custom", path: [k], message: M.spec_label });
          }
        }
      })
      .optional(),
    needs_photo: z.boolean().optional(),
    featured: z.boolean().optional(),
  })
  .refine(someKey, M.some_key);
export type ProductDetails = z.infer<typeof productDetailsSchema>;

const LANGS = ["en", "bn"] as const;

/** An icon-set name as the storefront's CategoryIcon reads it ("camera", "network-switch"). */
const ICON_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** FAQ rows: each language needs its question and answer together, and a row needs one. */
const faqRows = z
  .array(
    z
      .strictObject({ q: pair(line(L.faq_question)), a: pair(text(L.faq_answer)) })
      .superRefine((row, ctx) => {
        for (const lang of LANGS) {
          if (!row.q[lang] !== !row.a[lang]) {
            ctx.addIssue({
              code: "custom",
              path: [row.q[lang] ? "a" : "q", lang],
              message: M.both,
            });
          }
        }
        if (!row.q.en && !row.q.bn && !row.a.en && !row.a.bn) {
          ctx.addIssue({ code: "custom", path: ["q"], message: M.question });
        }
      }),
  )
  .max(L.faqs);

type Pair = { en: string; bn: string };
type Bottom = { bottom_heading?: Pair; bottom_text?: Pair };

/** The heading and text under the products travel together, and in each language as a pair. */
function bottomTogether(v: Bottom, ctx: z.RefinementCtx) {
  if (!v.bottom_heading !== !v.bottom_text) {
    ctx.addIssue({
      code: "custom",
      path: [v.bottom_heading ? "bottom_text" : "bottom_heading"],
      message: M.together,
    });
    return;
  }
  for (const lang of LANGS) {
    if (!v.bottom_heading?.[lang] !== !v.bottom_text?.[lang]) {
      ctx.addIssue({
        code: "custom",
        path: [v.bottom_heading?.[lang] ? "bottom_text" : "bottom_heading", lang],
        message: M.both,
      });
    }
  }
}

/**
 * A category page's text: Bangla name (`name_bn`; the English name is the category's own),
 * header note, intro (`description` is the category's own English
 * description, `description_bn` its Bangla twin), the block and FAQ under the grid, and the SEO
 * overrides. The storefront shows the bottom block only with a heading and a body in that
 * language, and a FAQ row only with a question and an answer, so a half-written one is refused.
 * Also where the category sits in the menus (issue 1118): `icon` (tiles, the mobile menu and the
 * mega menu promo; an unknown name shows the generic icon), `menu_group` (the mega menu column
 * heading a sub-category is listed under) and `featured` (true = one of the home page's
 * category tiles).
 */
export const categoryContentSchema = z
  .strictObject({
    name_bn: line(L.name).optional(),
    icon: z
      .string()
      .trim()
      .max(L.icon)
      .refine((s) => s === "" || ICON_NAME.test(s), M.icon)
      .optional(),
    menu_group: pair(line(L.menu_group)).optional(),
    featured: z.boolean().optional(),
    note: line(L.note).optional(),
    note_bn: line(L.note).optional(),
    description: text(L.intro).optional(),
    description_bn: text(L.intro).optional(),
    // The price list page's quick answer (issue 1082; read by priceListAnswer in the storefront's
    // lib/catalog/price-list.ts). Empty: the page writes its own from the real prices.
    price_list_answer: text(L.price_list_answer).optional(),
    price_list_answer_bn: text(L.price_list_answer).optional(),
    bottom_heading: pair(line(L.bottom_heading)).optional(),
    bottom_text: pair(text(L.bottom_text)).optional(),
    faqs: faqRows.optional(),
    ...seoFields,
  })
  .superRefine(bottomTogether)
  .refine(someKey, M.some_key);
export type CategoryContent = z.infer<typeof categoryContentSchema>;

/**
 * A brand page's own text (issue 164), the same blocks as a category page: the intro under the
 * heading (`description`, the brand's own `{en, bn}` column), the heading and text under the
 * products (the "why buy" copy), the FAQ, and the SEO overrides with their `_bn` twins.
 * And the hub's staff-set extras (issue 165, owner 19 Dec 2026): `official_partner` and
 * `genuine` (true = that badge shows; nothing shows without the tick), `series` (the series
 * chips: a label, English required and Bangla optional, and a link to a page of this shop) and
 * `best_sellers` (product handles: the shop's own pick, shown only when too few products have
 * sales in the last 30 days).
 */
export const brandContentSchema = z
  .strictObject({
    description: pair(text(L.intro)).optional(),
    bottom_heading: pair(line(L.bottom_heading)).optional(),
    bottom_text: pair(text(L.bottom_text)).optional(),
    faqs: faqRows.optional(),
    official_partner: z.boolean().optional(),
    genuine: z.boolean().optional(),
    series: z
      .array(
        z.strictObject({
          label: z.strictObject({
            en: line(L.series_label).pipe(z.string().min(1, M.series_label)),
            bn: line(L.series_label),
          }),
          href: z
            .string()
            .trim()
            .max(L.url)
            .refine((s) => seriesLink(s) !== undefined, M.series_link),
        }),
      )
      .max(L.series)
      .optional(),
    best_sellers: handles(L.best_sellers).optional(),
    ...seoFields,
  })
  .superRefine(bottomTogether)
  .refine(someKey, M.some_key);
export type BrandContent = z.infer<typeof brandContentSchema>;

/** Staff-written text uses 0-9, the same rule as the shop's own copy. */
const latinLine = (max: number) => line(max).refine((s) => !/[০-৯]/.test(s), M.latin_digits);
const latinText = (max: number) => text(max).refine((s) => !/[০-৯]/.test(s), M.latin_digits);
/** `{en, bn}` or null (cleared). Either language may be empty: that language keeps the template. */
const overridePair = (max: number) => z.union([z.null(), pair(latinLine(max))]);

/**
 * An indexable filter landing page (issues 311, 859). The intro is required in both languages:
 * the page is in the sitemap in both, and a page without its own text is a duplicate of the
 * category page. Title, H1 and meta description are optional overrides of the template (empty
 * language = the template). Search-demand fields are staff notes and are not shown in the shop.
 * A patch may omit any of them; `null` clears an override or a demand field.
 */
export const filterPageSchema = z.strictObject({
  intro: z
    .strictObject({
      en: latinText(L.intro).pipe(z.string().min(1, M.required)),
      bn: latinText(L.intro).pipe(z.string().min(1, M.required)),
    })
    .optional(),
  seo_title: overridePair(L.seo_title).optional(),
  h1: overridePair(L.seo_title).optional(),
  seo_description: overridePair(L.seo_description).optional(),
  published: z.boolean().optional(),
  target_query: z.union([z.null(), latinLine(200)]).optional(),
  search_volume: z.union([z.null(), z.number().int().min(0).max(100_000_000)]).optional(),
  demand_notes: z.union([z.null(), latinText(L.intro)]).optional(),
});
export type FilterPageContent = z.infer<typeof filterPageSchema>;

const SCHEMAS = {
  product_seo: productSeoSchema,
  product_content: productContentSchema,
  product_details: productDetailsSchema,
  category_content: categoryContentSchema,
  brand_content: brandContentSchema,
  filter_page: filterPageSchema,
} as const;
export type ContentKind = keyof typeof SCHEMAS;

/** The cleaned patch, or readable errors for an admin form. */
export function validateContent(kind: ContentKind, value: unknown) {
  const result = SCHEMAS[kind].safeParse(value);
  return result.success
    ? { ok: true as const, value: result.data as Record<string, unknown> }
    : { ok: false as const, error: z.prettifyError(result.error) };
}
