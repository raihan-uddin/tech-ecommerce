/**
 * Read rules for staff-written page content kept in Medusa `metadata` (category bottom text and
 * FAQ, SEO overrides, product content cards). One set of rules for both sides: the storefront
 * reads with these (a value that breaks a rule is not shown) and the admin routes save with the
 * strict schemas in `./content.ts`, which are built on the same functions and limits.
 * Pure functions, no dependencies and no `import.meta`: the backend's Jest loads this file.
 */

/** A longer SEO override is ignored by the storefront, not cut: a broken title is worse. */
export const SEO_TITLE_MAX = 120;
export const SEO_DESCRIPTION_MAX = 320;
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
