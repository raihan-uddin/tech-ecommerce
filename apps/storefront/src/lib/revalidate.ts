import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { localeUrl } from "../i18n/alternates.ts";
import { tags as cacheTags } from "./data/tags.ts";

// Signed on-demand revalidation (ADR 0006 §1). The caller (Medusa worker) sends:
//   x-revalidate-timestamp: <unix seconds>
//   x-revalidate-signature: sha256=<hex HMAC-SHA256 of "<timestamp>.<raw body>" with REVALIDATE_SECRET>
//   body: {"tags": ["product:abc", "listing"]}
// The CMS container signs with its own CMS_REVALIDATE_SECRET and may name CMS_TAGS only (issue 586).

export const MAX_SKEW_SECONDS = 300;

export function sign(secret: string, timestamp: string, body: string): string {
  return "sha256=" + createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

export function verifySignature(
  secret: string,
  timestamp: string | null,
  body: string,
  signature: string | null,
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  if (!timestamp || !signature || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(nowSeconds - Number(timestamp)) > MAX_SKEW_SECONDS) return false;
  const expected = Buffer.from(sign(secret, timestamp, body));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

let cmsSecretRefused = false;

/**
 * The CMS's own secret for /api/revalidate (issue 586), or undefined: not set, or refused because
 * it is short, the example's placeholder or the backend's secret (which may drop every tag).
 */
export function cmsSecret(
  env: Readonly<Record<string, string | undefined>>,
  warn: (message: string) => void = console.warn,
): string | undefined {
  const secret = env.CMS_REVALIDATE_SECRET;
  if (!secret) return undefined;
  if (secret.length >= 32 && !secret.startsWith("change-me") && secret !== env.REVALIDATE_SECRET)
    return secret;
  if (!cmsSecretRefused) {
    cmsSecretRefused = true;
    warn("CMS_REVALIDATE_SECRET refused: it needs its own value of at least 32 characters");
  }
  return undefined;
}

/** All that the CMS may drop. Every page reads them, so each accepted signal is a re-render. */
export const CMS_TAGS: readonly string[] = [
  cacheTags.cmsPosts,
  cacheTags.cmsPages,
  cacheTags.cmsMenus,
];

let cmsSignals: number[] = [];

/** At most 4 CMS signals a minute and 60 an hour; a refused one does not count. */
export function cmsSignalAllowed(now = Date.now()): boolean {
  cmsSignals = cmsSignals.filter((at) => now - at < 3_600_000);
  if (cmsSignals.length >= 60 || cmsSignals.filter((at) => now - at < 60_000).length >= 4)
    return false;
  cmsSignals.push(now);
  return true;
}

export const revalidateBody = z.strictObject({
  tags: z.array(z.string().min(1).max(256)).min(1).max(100),
  /** Extra locale-free page paths to purge at the edge, e.g. a product's category pages (#23). */
  paths: z
    .array(
      z
        .string()
        .max(256)
        .regex(/^\/[^\s?#]*$/),
    )
    .max(100)
    .optional(),
});

/**
 * URLs to purge at the edge right away, in every locale (ADR 0006 §2, #23): product pages, the
 * home page when listings changed, and the given paths (category pages).
 */
export function purgeUrls(
  tags: string[],
  origin: string,
  locales: readonly ("en" | "bn")[],
  paths: readonly string[] = [],
): string[] {
  const pages = [
    ...tags.filter((t) => t.startsWith("product:")).map((t) => `/${t.slice("product:".length)}`),
    ...(tags.includes("listing") ? ["/"] : []),
    ...paths,
  ];
  return [...new Set(pages)].flatMap((p) => locales.map((l) => localeUrl(p, l, origin)));
}

/**
 * How each tag of a signed request is dropped. Everything expires at once (ADR 0006: a price
 * change must show within 60 s), except two price-free tags served stale while they refresh in
 * the background: the shared catalogue data (`catalog`), which `listing` also drops, so a render
 * right after a product edit fetches only its own data (#1098); and the published theme
 * (`theme`), so the first visitor after a publish gets the page at once and the next one the new
 * look (issue 1454). A publish that opens or closes pages sends `theme-switches` too, which expires
 * at once (issue 2529).
 */
export function tagRevalidations(tags: readonly string[]): { tag: string; stale: boolean }[] {
  const all = tags.includes(cacheTags.listing) ? [...tags, cacheTags.catalog] : tags;
  return [...new Set(all)].map((tag) => ({
    tag,
    stale: tag === cacheTags.catalog || tag === cacheTags.theme,
  }));
}
