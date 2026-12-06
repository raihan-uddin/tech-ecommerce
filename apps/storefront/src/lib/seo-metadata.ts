import type { Metadata } from "next";
import type { Locale } from "next-intl";

// Shared Open Graph + Twitter card metadata and per-entity Medusa metadata overrides
// (technical-seo-spec §3, issue 852 / #262). One source of truth: Twitter tags always mirror OG.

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

export interface SeoOverrides {
  title?: string;
  description?: string;
  ogImage?: string;
}

/**
 * Per-entity SEO overrides from Medusa `metadata` (`seo_title`, `seo_description`, `og_image`,
 * plus `_bn` variants when `localizeText` is true so English overrides never leak onto `/bn`
 * category pages).
 */
export function seoOverrides(
  metadata: Record<string, unknown> | null | undefined,
  locale: Locale,
  { localizeText = false }: { localizeText?: boolean } = {},
): SeoOverrides {
  if (!metadata) return {};
  const title = localizeText
    ? str(locale === "bn" ? metadata.seo_title_bn : metadata.seo_title)
    : ((locale === "bn" ? str(metadata.seo_title_bn) : undefined) ?? str(metadata.seo_title));
  const description = localizeText
    ? str(locale === "bn" ? metadata.seo_description_bn : metadata.seo_description)
    : ((locale === "bn" ? str(metadata.seo_description_bn) : undefined) ??
      str(metadata.seo_description));
  const ogImage = safeOgImage(metadata.og_image);
  return {
    ...(title ? { title } : {}),
    ...(description ? { description } : {}),
    ...(ogImage ? { ogImage } : {}),
  };
}

export interface SocialMetaInput {
  title: string;
  description?: string;
  url: string;
  image?: string;
  siteName?: string;
}

/**
 * Open Graph and Twitter card metadata built from the exact same data:
 * `twitter:card` is `summary_large_image` when the page has an image, otherwise `summary`.
 */
export function socialMetadata({
  title,
  description,
  url,
  image,
  siteName,
}: SocialMetaInput): Pick<Metadata, "openGraph" | "twitter"> {
  const safeImage = safeOgImage(image);
  return {
    openGraph: {
      type: "website",
      ...(siteName ? { siteName } : {}),
      title,
      ...(description ? { description } : {}),
      url,
      ...(safeImage ? { images: [safeImage] } : {}),
    },
    twitter: {
      card: safeImage ? "summary_large_image" : "summary",
      title,
      ...(description ? { description } : {}),
      ...(safeImage ? { images: [safeImage] } : {}),
    },
  };
}
