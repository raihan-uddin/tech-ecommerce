// What the 404 page tells the shop (issue 517): the address that was missing and, when the browser
// has one, the page that linked to it. Nothing else: no query string, no cookie, no identifier.
// The backend keeps the path and the referrer's host only (apps/backend src/lib/not-found-log.ts).

export interface NotFoundReport {
  path: string;
  referrer?: string;
}

const MAX_PATH = 500;
const MAX_REFERRER = 2000;

/**
 * The report body for a missing page, or null when there is nothing worth sending (not a path, or
 * the shop's own machinery). The referrer is cut to its origin here already, so a search query
 * or a token in the referring page's address never leaves the browser.
 */
export function notFoundReport(pathname: string, referrer: string): NotFoundReport | null {
  if (!pathname.startsWith("/") || pathname.startsWith("//") || pathname.length > MAX_PATH) {
    return null;
  }
  if (/^\/(?:api|_next)(?:\/|$)/.test(pathname)) return null;
  let origin: string | undefined;
  try {
    const url = new URL(referrer);
    if (
      (url.protocol === "https:" || url.protocol === "http:") &&
      referrer.length <= MAX_REFERRER
    ) {
      origin = url.origin;
    }
  } catch {
    // No referrer, or one that is not a URL.
  }
  return { path: pathname, ...(origin ? { referrer: origin } : {}) };
}
