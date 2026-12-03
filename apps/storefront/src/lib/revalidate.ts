import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { localePath } from "../i18n/alternates.ts";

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
});

/** URLs to purge at the edge right away: product pages and their /bn twins (ADR 0006 §2). */
export function purgeUrls(
  tags: string[],
  origin: string,
  locales: readonly ("en" | "bn")[],
): string[] {
  return tags
    .filter((t) => t.startsWith("product:"))
    .flatMap((t) => locales.map((l) => origin + localePath(`/${t.slice("product:".length)}`, l)));
}
