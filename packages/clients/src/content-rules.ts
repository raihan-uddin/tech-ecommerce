/**
 * Read rules for staff-written page content kept in Medusa `metadata` (category bottom text and
 * FAQ, SEO overrides, product content cards). One set of rules for both sides: the storefront
 * reads with these (a value that breaks a rule is not shown) and the admin routes save with the
 * strict schemas in `./content.ts`, which are built on the same functions and limits.
 * Pure functions, no dependencies and no `import.meta`: the backend's Jest loads this file.
 */

// --- Counting characters (issue 304) ---
// Every length limit on staff-written text counts characters as a reader sees them: an emoji, a
// letter with its marks, or a Bangla letter with its vowel signs and joined consonants is one.
// The admin counters, the save check and the storefront all use `charCount`, so they agree.

const BN_CONSONANT =
  /^[\u0995-\u09A8\u09AA-\u09B0\u09B2\u09B6-\u09B9\u09DC\u09DD\u09DF\u09F0\u09F1]/;
/** Ends in a hasanta that joins the next consonant (a nukta or ZWJ may follow it). */
const BN_JOINS_NEXT = /\u09CD(?:\u200D|\u09BC)*$/;
/** `null`: this runtime has none (Firefox before 125), see `codePointChars`. */
let segmenter: Intl.Segmenter | null | undefined;

/** A pattern this runtime may not know (`\p{…}`): one that matches nothing then, never an error. */
function pattern(source: string): RegExp {
  try {
    return new RegExp(source, "u");
  } catch {
    return /(?!)/;
  }
}
/** Marks, vowel signs, joiners and skin tones: they belong to the letter or emoji before them. */
let joinsPrevious: RegExp | undefined;
/** An emoji: after a zero-width joiner it is part of the same picture ("👨‍👩‍👧"). */
let picture: RegExp | undefined;

/**
 * Without `Intl.Segmenter`: the text's code points, each mark, joiner and joined emoji kept on the
 * character before it. The same count as the segmenter for ordinary English, Bangla and emoji
 * text; a few rare cases (a flag) count one more, so the admin is then stricter than the server.
 */
function codePointChars(text: string): string[] {
  joinsPrevious ??= pattern("^[\\p{M}\\p{Emoji_Modifier}\\u200C\\u200D]");
  picture ??= pattern("^\\p{Extended_Pictographic}");
  const out: string[] = [];
  for (const point of Array.from(text)) {
    const last = out.length - 1;
    if (
      last >= 0 &&
      (joinsPrevious.test(point) || (out[last]!.endsWith("\u200D") && picture.test(point)))
    ) {
      out[last] += point;
    } else out.push(point);
  }
  return out;
}

/** Grapheme clusters from the runtime's segmenter, or from `codePointChars`: never throws. */
function graphemes(text: string): string[] {
  if (segmenter === undefined) {
    try {
      segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
    } catch {
      segmenter = null;
    }
  }
  if (segmenter) {
    try {
      return Array.from(segmenter.segment(text), (s) => s.segment);
    } catch {
      // a segmenter that fails on this text: count without it
    }
  }
  return codePointChars(text);
}

/**
 * The text as its characters (grapheme clusters). A Bangla conjunct ("ক্ষ", "ন্ত্র") is kept in
 * one piece here too, so the result does not depend on how new the browser's Unicode data is.
 */
export function textChars(text: string): string[] {
  const out: string[] = [];
  for (const segment of graphemes(text)) {
    const last = out.length - 1;
    if (last >= 0 && BN_JOINS_NEXT.test(out[last]!) && BN_CONSONANT.test(segment)) {
      out[last] += segment;
    } else out.push(segment);
  }
  return out;
}

/** How many characters a reader sees. */
export const charCount = (text: string): number => textChars(text).length;

/**
 * No real text needs more stored code units than this per character it is allowed (Bangla takes
 * about two): a guard against one "character" carrying thousands of stacked marks.
 */
export const STORED_UNITS_PER_CHAR = 4;

/** At most `max` characters, and no more stored than `max` real characters could need. */
export const fitsChars = (text: string, max: number): boolean =>
  text.length <= max || (text.length <= max * STORED_UNITS_PER_CHAR && charCount(text) <= max);

export type LengthTone = "ok" | "warn" | "error";
/**
 * `over` says why a text is refused: more characters than the limit ("chars"), or within the
 * count but more stored than that many characters may need ("stored", `STORED_UNITS_PER_CHAR`).
 */
export type LengthCheck = { count: number; tone: LengthTone; over?: "chars" | "stored" };

/**
 * The one rule every length counter follows (issues 304, 1648): fine up to the recommended length
 * (`shown`), a warning above it, an error exactly when the save refuses the text (`fitsChars`
 * against the hard limit `max`). The counters draw this, so they cannot disagree with the save.
 */
export function lengthCheck(text: string, limits: { shown?: number; max?: number }): LengthCheck {
  const count = charCount(text);
  const { shown, max } = limits;
  if (max !== undefined && !fitsChars(text, max)) {
    return { count, tone: "error", over: count > max ? "chars" : "stored" };
  }
  return { count, tone: shown !== undefined && count > shown ? "warn" : "ok" };
}

/** A longer SEO override is ignored by the storefront, not cut: a broken title is worse. */
export const SEO_TITLE_MAX = 120;
export const SEO_DESCRIPTION_MAX = 320;
/**
 * What search engines show of a meta description (A05 143:414): the admin warns above this many
 * characters, nothing is cut. A title is shown up to about this many.
 */
export const SERP_DESCRIPTION_CHARS = 155;
export const SERP_TITLE_CHARS = 60;
/** Longest MPN (manufacturer part number) the feeds accept (Google: 70). */
export const MPN_MAX = 70;
/** The category header note chip (`note`, `note_bn`). */
export const CATEGORY_NOTE_MAX = 80;
/** How many FAQ rows a category page will show. */
export const CATEGORY_FAQ_CAP = 12;
/** Most products linked under "Compare with" on a product page. */
export const COMPARE_LIMIT = 3;
/** Most products in "Frequently Bought Together" besides the product itself (T-03 198:3820). */
export const BOUGHT_WITH_LIMIT = 3;

const SITE_IMAGE_PATH = /^\/(?![/\\])[^\s\\]+$/;

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim() : undefined;

/** Accepts a safe site-relative path ("/media/x.jpg") or an https:// URL; rejects everything else. */
export function safeOgImage(raw: unknown): string | undefined {
  const s = str(raw);
  if (!s) return undefined;
  if (SITE_IMAGE_PATH.test(s)) return s;
  try {
    const u = new URL(s);
    return u.protocol === "https:" ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A product's canonical override (issue 304): a path on this site ("/dahua-ipc-hfw1230s"), never
 * another domain, a query or a fragment. The storefront builds the full URL with its own origin
 * (and `/bn` on Bangla pages), so the override works on staging and production alike.
 */
const SITE_PAGE_PATH = /^\/(?![/\\])[^\s\\?#]*$/;
export function canonicalPath(raw: unknown): string | undefined {
  const s = str(raw);
  return s && SITE_PAGE_PATH.test(s) ? s : undefined;
}

/**
 * A series chip's link on a brand page (issue 165): a page of this shop, usually a filtered
 * category or a search ("/cctv-camera?attr_series=wizsense", "/search?q=wizsense"). A query is
 * allowed, a fragment, another domain and the "/bn" prefix are not: the storefront adds the
 * shopper's language itself.
 */
const SITE_LINK_PATH = /^\/(?![/\\])(?!bn(?:[/?]|$))[^\s\\#]*$/;
export function seriesLink(raw: unknown): string | undefined {
  const s = str(raw);
  return s && SITE_LINK_PATH.test(s) ? s : undefined;
}

/**
 * A GTIN-8, GTIN-12 (UPC), GTIN-13 (EAN) or GTIN-14 with a correct check digit, digits only, or
 * null. Spaces and hyphens as printed on a box are dropped first.
 */
export function validGtin(raw: unknown): string | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const s = String(raw).replace(/[\s-]/g, "");
  if (!/^(?:\d{8}|\d{12,14})$/.test(s)) return null;
  const digits = [...s].map(Number);
  const check = digits.pop()!;
  // From the right: weights 3, 1, 3, 1… on the digits before the check digit.
  const sum = digits.reverse().reduce((acc, d, i) => acc + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check ? s : null;
}

/** An https link to a .pdf file, or null: the link says "PDF", so anything else is not shown. */
export function specPdfUrl(v: unknown): string | null {
  const raw = str(v);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && /\.pdf$/i.test(url.pathname) ? url.href : null;
  } catch {
    return null;
  }
}

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

/**
 * The video id of a YouTube link (youtube.com/watch?v=…, youtu.be/…, /shorts/…, /embed/…), or
 * null: the product page links only to a video on YouTube, so anything else is not shown.
 */
export function youtubeVideoId(v: unknown): string | null {
  const raw = str(v);
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const host = url.hostname.replace(/^(www|m)\./, "");
  let id: string | null | undefined = null;
  if (host === "youtu.be") id = url.pathname.split("/")[1];
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    const [first, second] = url.pathname.split("/").slice(1);
    id =
      first === "watch"
        ? url.searchParams.get("v")
        : ["shorts", "embed", "live"].includes(first ?? "")
          ? second
          : null;
  }
  return id && YOUTUBE_ID.test(id) ? id : null;
}

// ---- Product video and 360° view (issue 733) ----------------------------------------------

const VIMEO_ID = /^\d{6,12}$/;

/**
 * The video id of a Vimeo link (vimeo.com/<id>, player.vimeo.com/video/<id>), or null. Played in
 * Vimeo's do-not-track mode (`dnt=1`).
 */
export function vimeoVideoId(v: unknown): string | null {
  const raw = str(v);
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  const host = url.hostname.replace(/^www\./, "");
  const parts = url.pathname.split("/").filter(Boolean);
  const id =
    host === "vimeo.com"
      ? parts[0]
      : host === "player.vimeo.com" && parts[0] === "video"
        ? parts[1]
        : null;
  return id && VIMEO_ID.test(id) ? id : null;
}

/**
 * A media file's address: an https URL without credentials, or a path on the shop itself
 * ("/media/x.mp4"), whose file name ends in one of `ext`. Never another scheme (no `javascript:`,
 * `data:`). Which host may serve it is the caller's rule (the media host, `ownMediaHost`).
 */
function mediaFile(v: unknown, ext: RegExp): string | null {
  const raw = str(v);
  if (!raw) return null;
  // The file name, lower case, without the query or fragment.
  if (SITE_IMAGE_PATH.test(raw)) return ext.test(raw.split(/[?#]/)[0]!.toLowerCase()) ? raw : null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return ext.test(url.pathname.toLowerCase()) ? url.href : null;
  } catch {
    return null;
  }
}

/** An uploaded product video: an `.mp4` file (https or a path on the shop), or null. */
export const mp4Url = (v: unknown) => mediaFile(v, /\.mp4$/);

/** One photo of a 360° view: a `.jpg`, `.jpeg`, `.png`, `.webp` or `.avif` photo, or null. */
export const frameUrl = (v: unknown) => mediaFile(v, /\.(jpe?g|png|webp|avif)$/);

/** Photos a 360° view needs and may have: fewer does not turn; more is too heavy to open. */
export const VIEW_360_MIN = 8;
export const VIEW_360_MAX = 72;

/** The product video `metadata.video_url` holds: YouTube, Vimeo, or an uploaded MP4. */
export type ProductVideo =
  { kind: "youtube"; id: string } | { kind: "vimeo"; id: string } | { kind: "mp4"; src: string };

/** The product video a link points to, or null (only YouTube, Vimeo and `.mp4` files). */
export function productVideo(v: unknown): ProductVideo | null {
  const youtube = youtubeVideoId(v);
  if (youtube) return { kind: "youtube", id: youtube };
  const vimeo = vimeoVideoId(v);
  if (vimeo) return { kind: "vimeo", id: vimeo };
  const src = mp4Url(v);
  return src ? { kind: "mp4", src } : null;
}

/**
 * Whether a media address is on one of `hosts` or a subdomain of one (media.<domain> on R2). A
 * path on the shop itself is the shop's own. Used for uploaded videos and 360° photos.
 */
export function ownMediaHost(address: string, hosts: readonly string[]): boolean {
  if (SITE_IMAGE_PATH.test(address)) return true;
  try {
    const host = new URL(address).hostname.toLowerCase();
    return hosts.some((h) => {
      const d = h.toLowerCase();
      return host === d || host.endsWith(`.${d}`);
    });
  } catch {
    return false;
  }
}
