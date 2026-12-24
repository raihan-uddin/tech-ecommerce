import {
  BOUGHT_WITH_LIMIT,
  COMPARE_LIMIT,
  frameUrl,
  ownMediaHost,
  productVideo,
  specPdfUrl,
  VIEW_360_MAX,
  VIEW_360_MIN,
  type ProductVideo,
} from "@technova/clients/content-rules";
import { publicStaffName } from "@technova/clients/staff-name";
import { site } from "../site.ts";
import { whatsappHref } from "../home-sections.ts";
import type { ProductDetail, SpecRow } from "./product-detail.ts";

// Product page content cards (T-03 198:3558, 198:3479, 198:3810, 198:3485; issue 904).
// One rule for all of them: a card or a field shows only when the product's own data backs it.
// Nothing here has a default, a placeholder or a shop-wide promise.

/** The shop's own notes on a product, from product `metadata`. Empty lists and nulls = not written. */
export interface ProductContent {
  /** `metadata.pros` */
  pros: string[];
  /** `metadata.cons` */
  cons: string[];
  /** `metadata.best_for` */
  bestFor: string[];
  /** `metadata.in_box` */
  inBox: string[];
  /** `metadata.summary_bn`: a short Bangla summary, shown on the Bangla (`bn`) page only. */
  summaryBn: string | null;
  /**
   * The shop note above Pros/Cons (issue 1501): `metadata.take_note`; on `/bn` `take_note_bn`,
   * falling back to `take_note` (then `noteLang` is "en", so the page marks it as English).
   */
  takeNote: string | null;
  takeNoteLang: "en" | "bn";
  /** `metadata.reviewed_by`: who reviewed the product; null for an email or an id (issue 1736). */
  reviewedBy: string | null;
  /** `metadata.reviewed_at`: a real `YYYY-MM-DD` date, or null. */
  reviewedAt: string | null;
  /** `metadata.compare_with`: handles of products to compare with (the page links only those that exist). */
  compareHandles: string[];
  /** `metadata.spec_pdf`: the spec sheet, only an https link to a .pdf file. */
  specPdf: string | null;
  /** `metadata.bought_with`: handles of products bought with this one (issue 907). */
  boughtWithHandles: string[];
  /**
   * `metadata.video_url`: the product video (issue 907; issue 733): a YouTube or Vimeo id, or an
   * uploaded `.mp4` on the shop's own media host; else null.
   */
  video: ProductVideo | null;
  /**
   * `metadata.view_360`: the 360° view's photos in turning order (issue 733), each on the shop's
   * own media host; empty unless there are 8 to 72 of them.
   */
  view360: string[];
  /** `metadata.documents`: the PDF downloads, in the staff's order (issue 808). */
  downloads: ProductDownload[];
  /**
   * The warranty terms in words (issue 303): `metadata.warranty_text`; on `/bn`
   * `warranty_text_bn`, falling back to `warranty_text` (then `warrantyTextLang` is "en").
   */
  warrantyText: string | null;
  warrantyTextLang: "en" | "bn";
  /**
   * `metadata.title_bn` and `metadata.description_bn` (issue 303): the product's name and
   * description in Bangla, on the Bangla (`bn`) page only. Null = not written: the page keeps
   * the English text (products are English unless staff wrote these).
   */
  titleBn: string | null;
  descriptionBn: string | null;
}

/** One PDF under "Downloads": its address (https, `.pdf`), its title in the page's language, its size. */
export interface ProductDownload {
  url: string;
  title: string;
  /** The title's language: "en" on the Bangla page when there is no Bangla title. */
  titleLang: "en" | "bn";
  bytes: number | null;
}

/** Most downloads one product shows (the admin refuses more). */
export const DOWNLOADS_LIMIT = 10;

/**
 * `metadata.documents` as the page lists them. An entry shows only with an https `.pdf` address
 * and an English title; the Bangla page uses the Bangla title when there is one. Anything else in
 * the list is skipped, so a bad entry never breaks the page.
 */
export function productDownloads(raw: unknown, locale?: string): ProductDownload[] {
  if (!Array.isArray(raw)) return [];
  const out: ProductDownload[] = [];
  for (const d of raw) {
    const o = (d ?? {}) as Record<string, unknown>;
    const t = (o.title ?? {}) as Record<string, unknown>;
    const url = specPdfUrl(o.url);
    const en = text(t.en);
    if (!url || !en) continue;
    const bn = locale === "bn" ? text(t.bn) : null;
    out.push({
      url,
      title: bn ?? en,
      titleLang: bn ? "bn" : "en",
      bytes:
        typeof o.size_bytes === "number" && Number.isFinite(o.size_bytes) && o.size_bytes >= 0
          ? o.size_bytes
          : null,
    });
    if (out.length >= DOWNLOADS_LIMIT) break;
  }
  return out;
}

// Shared with the admin route that saves these keys (`@technova/clients/content-rules`):
// most products linked under "Compare with" (198:3594 draws three), and which link is a spec PDF.
export { BOUGHT_WITH_LIMIT, COMPARE_LIMIT, specPdfUrl };
/** Rows in the At a glance box. */
const GLANCE_SPECS = 4;
const GLANCE_FEATURES = 3;

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
/** A real calendar date `YYYY-MM-DD`, else null. */
const isoDate = (v: unknown) => {
  const s = text(v);
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : null;
};

/** "22 Dec 2026" in the page's language: Bangla month names on bn, Latin digits on both. */
export function reviewedDate(iso: string, locale?: string): string {
  return new Intl.DateTimeFormat(locale === "bn" ? "bn-BD-u-nu-latn" : "en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${iso}T00:00:00Z`));
}

const list = (v: unknown): string[] =>
  Array.isArray(v) ? v.map(text).filter((s): s is string => s !== null) : [];

export function productContent(
  metadata: Record<string, unknown> | null | undefined,
  locale?: string,
): ProductContent {
  const meta = metadata ?? {};
  // The English page never shows Bangla note text; /bn falls back to the English note.
  const noteBn = locale === "bn" ? text(meta.take_note_bn) : null;
  const warrantyBn = locale === "bn" ? text(meta.warranty_text_bn) : null;
  return {
    pros: list(meta.pros),
    cons: list(meta.cons),
    bestFor: list(meta.best_for),
    inBox: list(meta.in_box),
    // The English page stays English: the Bangla summary belongs to the /bn page only.
    summaryBn: locale === undefined || locale === "bn" ? text(meta.summary_bn) : null,
    takeNote: noteBn ?? text(meta.take_note),
    takeNoteLang: noteBn ? "bn" : "en",
    reviewedBy: publicStaffName(meta.reviewed_by),
    reviewedAt: isoDate(meta.reviewed_at),
    compareHandles: [...new Set(list(meta.compare_with))].slice(0, COMPARE_LIMIT),
    specPdf: specPdfUrl(meta.spec_pdf),
    boughtWithHandles: [...new Set(list(meta.bought_with))].slice(0, BOUGHT_WITH_LIMIT),
    video: ownVideo(meta.video_url),
    view360: ownFrames(meta.view_360),
    downloads: productDownloads(meta.documents, locale),
    warrantyText: warrantyBn ?? text(meta.warranty_text),
    warrantyTextLang: warrantyBn ? "bn" : "en",
    titleBn: locale === "bn" ? text(meta.title_bn) : null,
    descriptionBn: locale === "bn" ? text(meta.description_bn) : null,
  };
}

/**
 * The name and description the product page shows (issue 303): the Bangla ones on `/bn` when
 * staff wrote them, each falling back to English on its own. `titleLang` and `descriptionLang`
 * say which language was used (the page marks it with `lang`); `titleEn` stays the product's own
 * name, for analytics. Everything is plain text: the page prints it, never as HTML.
 */
export function withPageText<P extends Pick<ProductDetail, "title" | "description" | "content">>(
  p: P,
) {
  const { titleBn, descriptionBn } = p.content;
  return {
    ...p,
    title: titleBn ?? p.title,
    titleLang: titleBn ? ("bn" as const) : ("en" as const),
    titleEn: p.title,
    description: descriptionBn ?? p.description,
    descriptionLang: descriptionBn ? ("bn" as const) : ("en" as const),
  };
}

/**
 * Whether a product page in another language still shows English product text, so the page says
 * "some details are in English" (issue 303): the name, a description that is written, any feature,
 * pro, con, "best for" or "in the box" line (those lists have no Bangla version, so one that is
 * written is English), a specification with English words (`englishSpec`), or a shop note,
 * warranty terms or a PDF title that fell back to English.
 */
export function showsEnglishText(
  p: Pick<ProductDetail, "description" | "specs" | "features" | "content"> & {
    titleLang: "en" | "bn";
    descriptionLang: "en" | "bn";
  },
): boolean {
  const c = p.content;
  return (
    p.titleLang === "en" ||
    (Boolean(p.description) && p.descriptionLang === "en") ||
    (c.takeNote !== null && c.takeNoteLang === "en") ||
    (c.warrantyText !== null && c.warrantyTextLang === "en") ||
    c.downloads.some((d) => d.titleLang === "en") ||
    p.specs.some(englishSpec) ||
    [p.features, c.pros, c.cons, c.bestFor, c.inBox].some((lines) => lines.length > 0)
  );
}

/**
 * A specification row reads as English when its label or its group's has no Bangla, or its value
 * has a Latin letter ("PoE", "2.8 mm"). A bare number, and Yes / No (which the page prints in its
 * own language), are not English text.
 */
const englishSpec = ({ label, value, group }: SpecRow) =>
  [label, group?.label ?? label].some((l) => !/\p{Script=Bengali}/u.test(l)) ||
  /\p{Script=Latin}/u.test(value ?? "");

/** An uploaded file is shown only from the shop's own media host (its domains or a subdomain). */
const own = (address: string) => ownMediaHost(address, site.domains);

/** The product video, or null: YouTube and Vimeo as they are, an `.mp4` only from our host. */
function ownVideo(v: unknown): ProductVideo | null {
  const video = productVideo(v);
  return video && (video.kind !== "mp4" || own(video.src)) ? video : null;
}

/** The 360° photos, all valid, distinct and ours, 8 to 72 of them; else none (no slot). */
function ownFrames(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const frames = v.map(frameUrl);
  if (frames.some((f) => f === null || !own(f))) return [];
  const unique = [...new Set(frames as string[])];
  return unique.length === frames.length &&
    unique.length >= VIEW_360_MIN &&
    unique.length <= VIEW_360_MAX
    ? unique
    : [];
}

/**
 * Whether the Our take card renders: the shop wrote at least one note, or a product to compare
 * with exists (`compareCount` = the linked products that were found). The warranty months alone
 * do not make a card: they have their own card and tab.
 */
export function hasOurTake(c: ProductContent, compareCount: number): boolean {
  return Boolean(
    c.pros.length ||
    c.cons.length ||
    c.bestFor.length ||
    c.inBox.length ||
    c.summaryBn ||
    c.takeNote ||
    compareCount > 0,
  );
}

/**
 * The At a glance box: the first spec rows (typed attributes, then key specs), or with no specs
 * the first key features. Null = no box.
 */
export function atAGlance(
  p: Pick<ProductDetail, "specs" | "features">,
): { specs: SpecRow[] } | { features: string[] } | null {
  if (p.specs.length) return { specs: p.specs.slice(0, GLANCE_SPECS) };
  if (p.features.length) return { features: p.features.slice(0, GLANCE_FEATURES) };
  return null;
}

/**
 * Need help choosing? (198:3877): how the shopper reaches the shop, from business settings only.
 * `chat` is the WhatsApp link (with `message` prefilled) when the settings have a valid number;
 * `hotline` the number to call. Null = the shop has neither, so there is no card.
 */
export function helpContact(
  business: { hotline?: string; whatsapp?: string } | null | undefined,
  message: string,
): { chat: string | null; hotline: string | null } | null {
  const chat = whatsappHref(business?.whatsapp, message);
  const hotline = text(business?.hotline);
  return chat || hotline ? { chat, hotline } : null;
}
