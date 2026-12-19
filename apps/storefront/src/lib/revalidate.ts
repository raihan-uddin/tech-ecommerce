import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { localeUrl } from "../i18n/alternates.ts";
import { tags as cacheTags } from "./data/tags.ts";

// Signed on-demand revalidation (ADR 0006 §1). The caller (Medusa worker) sends:
//   x-revalidate-timestamp: <unix seconds>
//   x-revalidate-signature: sha256=<hex HMAC-SHA256 of "<timestamp>.<raw body>" with REVALIDATE_SECRET>
//   body: {"tags": ["product:abc", "listing"]}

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
 * look (issue 1454).
 */
export function tagRevalidations(tags: readonly string[]): { tag: string; stale: boolean }[] {
  const all = tags.includes(cacheTags.listing) ? [...tags, cacheTags.catalog] : tags;
  return [...new Set(all)].map((tag) => ({
    tag,
    stale: tag === cacheTags.catalog || tag === cacheTags.theme,
  }));
}
