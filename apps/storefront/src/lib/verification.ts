import type { Metadata } from "next";
import { isProductionHost } from "./hosts.ts";

// Search engine verification tags (SEO Center, issue 526). The tokens come from admin settings;
// the tags render only when the canonical address (SITE_URL) is a production domain, so staging
// and previews never claim the property. Checked from the configured address, not the request,
// so pages stay statically cacheable.

const TOKEN = /^[A-Za-z0-9_-]{1,100}$/;

/** Next.js `verification` metadata, or undefined when there is nothing to render here. */
export function verificationMeta(
  tokens: { google?: string; bing?: string } | undefined,
  siteUrl: string,
  domains: readonly string[],
): Metadata["verification"] {
  let host: string;
  try {
    host = new URL(siteUrl).host;
  } catch {
    return undefined;
  }
  if (!isProductionHost(host, domains)) return undefined;
  const google = tokens?.google?.trim();
  const bing = tokens?.bing?.trim();
  const out: NonNullable<Metadata["verification"]> = {};
  if (google && TOKEN.test(google)) out.google = google;
  if (bing && TOKEN.test(bing)) out.other = { "msvalidate.01": bing };
  return Object.keys(out).length ? out : undefined;
}
