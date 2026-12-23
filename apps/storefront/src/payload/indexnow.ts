import type { CollectionAfterChangeHook, CollectionSlug } from "payload";
import { guidePath } from "../lib/cms/paths.ts";
import { isProductionHost } from "../lib/hosts.ts";
import { indexNowKey } from "../lib/indexnow.ts";
import { siteDomains } from "./enabled.ts";
import { richTextPlain } from "./text.ts";

// IndexNow for CMS content (issue 586), with the rules of the backend's lib/indexnow.ts
// (issue 523): the key is INDEXNOW_KEY, pings go out only when SITE_URL is set to a production
// domain of the client (bare or www.), and only URLs a search engine may index are sent. For an
// article or an info page that is each language that is published and translated: a draft, an
// unpublished page and an untranslated /bn page (noindex, or a redirect to English) are never
// sent, as the backend never sends an unpublished product. A slug change sends the new address.
// Best effort: a failure is logged and never fails the save.

export const ENDPOINT = "https://api.indexnow.org/indexnow";

/** The canonical origin and the key, or null when IndexNow is off for this installation. */
export function indexNowSite(
  env: NodeJS.ProcessEnv = process.env,
  domains: readonly string[] = siteDomains(),
): { origin: string; host: string; key: string } | null {
  const key = indexNowKey(env.INDEXNOW_KEY);
  if (!key || !env.SITE_URL) return null;
  try {
    const site = new URL(env.SITE_URL);
    return isProductionHost(site.host, domains)
      ? { origin: site.origin, host: site.host, key }
      : null;
  } catch {
    return null;
  }
}

const text = (value: unknown, locale: "en" | "bn"): string => {
  const v = value && typeof value === "object" ? (value as Record<string, unknown>)[locale] : "";
  return typeof v === "string" ? v.trim() : "";
};

/**
 * The indexable URLs of one published document read with locale "all": English, and /bn when
 * Bangla is written (an article needs a title and a body, a page a title, as on the shop).
 */
export function contentUrls(collection: string, doc: unknown, origin: string): string[] {
  if (!doc || typeof doc !== "object") return [];
  const d = doc as { _status?: unknown; slug?: unknown; title?: unknown; body?: unknown };
  if (d._status !== "published" || typeof d.slug !== "string" || !d.slug) return [];
  const path =
    collection === "posts" ? guidePath(d.slug) : collection === "pages" ? `/${d.slug}` : null;
  if (!path) return [];
  const body = d.body && typeof d.body === "object" ? (d.body as Record<string, unknown>) : {};
  const written = (locale: "en" | "bn") =>
    text(d.title, locale) !== "" &&
    (collection !== "posts" || richTextPlain(body[locale]).trim() !== "");
  return [
    ...(written("en") ? [`${origin}${path}`] : []),
    ...(written("bn") ? [`${origin}/bn${path}`] : []),
  ];
}

/** One request with every URL. Returns the HTTP status, or null (off, nothing to send, failed). */
export async function submitIndexNow(
  urls: string[],
  warn: (message: string) => void,
  env: NodeJS.ProcessEnv = process.env,
  domains?: readonly string[],
): Promise<number | null> {
  const site = indexNowSite(env, domains);
  if (!site || !urls.length) return null;
  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        host: site.host,
        key: site.key,
        keyLocation: `${site.origin}/${site.key}.txt`,
        urlList: urls,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    // 200 and 202 (accepted, key check pending) are both fine.
    if (!res.ok) warn(`[indexnow] answered ${res.status}`);
    return res.status;
  } catch (err) {
    warn(`[indexnow] failed: ${(err as Error).name}`);
    return null;
  }
}

/** After a publish of an article or a page: its URLs go to IndexNow. Never throws. */
export const indexNowContent: CollectionAfterChangeHook = async ({
  collection,
  context,
  doc,
  req,
}) => {
  if (context?.disableRevalidate || doc?._status !== "published") return doc;
  const site = indexNowSite();
  if (!site) return doc;
  const warn = (message: string) => req.payload.logger.warn(message);
  try {
    // The save returns one language; the other decides whether /bn is sent. Only the transaction
    // is passed on: Payload would switch a shared `req` to locale "all" for the rest of the save.
    const all = await req.payload.findByID({
      collection: collection.slug as CollectionSlug,
      id: doc.id,
      locale: "all",
      depth: 0,
      req: { transactionID: req.transactionID },
    });
    // Not awaited: the editor does not wait for the search engines.
    void submitIndexNow(contentUrls(collection.slug, all, site.origin), warn);
  } catch (err) {
    warn(`[indexnow] lookup failed: ${(err as Error).message}`);
  }
  return doc;
};
