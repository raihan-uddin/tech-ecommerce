import { publicStaffName } from "@technova/clients/staff-name";
import { localeUrl } from "../../i18n/alternates.ts";
import { slugify } from "../../payload/text.ts";
import { authorPath, guidePath } from "./paths.ts";
import { postTranslated, toGuideCard, type GuideCard } from "./present.ts";
import type { CmsAuthor, CmsCatalogue, CmsFaq, CmsPost, LocaleCode } from "./types.ts";

// The public article (issue 522). Pure: the route 404s on `off` and `missing`,
// and a language with no title or body is a 200 noindex page (`untranslated`).

export type ArticleHeading = { id: string; text: string; level: 2 | 3 };

export type ArticleModel = {
  post: CmsPost;
  card: GuideCard;
  author: CmsAuthor | null;
  headings: ArticleHeading[];
  faqs: CmsFaq[];
  /** The other language, when that language is published. */
  otherLocale: LocaleCode | null;
};

export type ArticleView =
  | { kind: "off" }
  | { kind: "missing" }
  | { kind: "untranslated"; path: string; otherLocale: LocaleCode | null }
  | ({ kind: "article"; path: string } & ArticleModel);

const LOCALES: readonly LocaleCode[] = ["en", "bn"];

/** http(s) or a same-site path. `javascript:`, `data:` and protocol-relative URLs are dropped. */
export function safePublicHref(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const url = value.trim();
  if (url.startsWith("/") && !url.startsWith("//") && !url.startsWith("/\\")) return url;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/**
 * An internal CMS link, only when the related post or author was populated with a slug. An author
 * whose name cannot be shown has no page (issue 1736), so the text stays without a link.
 */
export function internalGuideHref(node: unknown): string | null {
  if (!isRecord(node) || !isRecord(node.fields) || node.fields.linkType !== "internal") return null;
  const doc = isRecord(node.fields.doc) ? node.fields.doc : null;
  const value = doc && isRecord(doc.value) ? doc.value : null;
  const slug = value && typeof value.slug === "string" ? value.slug : "";
  if (!slug) return null;
  if (doc?.relationTo === "posts") return guidePath(slug);
  if (doc?.relationTo === "authors") return publicStaffName(value?.name) ? authorPath(slug) : null;
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nodeText(node: unknown): string {
  if (!isRecord(node)) return "";
  if (typeof node.text === "string") return node.text;
  if (!Array.isArray(node.children)) return "";
  return node.children.map(nodeText).join("");
}

/** A heading that belongs in the TOC. A body h1 counts as h2, so the page keeps one h1. */
export function tocHeading(node: unknown): { text: string; level: 2 | 3 } | null {
  if (!isRecord(node) || node.type !== "heading") return null;
  const tag = node.tag === "h1" ? "h2" : node.tag;
  const text = nodeText(node).trim();
  if ((tag !== "h2" && tag !== "h3") || !text) return null;
  return { text, level: tag === "h3" ? 3 : 2 };
}

/** Headings in document order. */
export function articleHeadings(body: unknown): ArticleHeading[] {
  const headings: ArticleHeading[] = [];
  const used = new Map<string, number>();
  const walk = (node: unknown) => {
    if (!isRecord(node)) return;
    const heading = tocHeading(node);
    if (heading) {
      const base = slugify(heading.text) || `section-${headings.length + 1}`;
      const count = (used.get(base) ?? 0) + 1;
      used.set(base, count);
      headings.push({
        id: count === 1 ? base : `${base}-${count}`,
        text: heading.text,
        level: heading.level,
      });
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) walk(child);
    }
  };
  const root = isRecord(body) && isRecord(body.root) ? body.root : body;
  walk(root);
  return headings;
}

export function articleLocales(post: CmsPost): LocaleCode[] {
  return LOCALES.filter((locale) => postTranslated(post, locale));
}

export function articleView(
  catalogue: CmsCatalogue | null,
  slug: string,
  locale: LocaleCode,
): ArticleView {
  if (!catalogue) return { kind: "off" };
  const post = catalogue.posts.find((item) => item.slug === slug);
  if (!post) return { kind: "missing" };
  const path = guidePath(slug);
  const other = LOCALES.find((code) => code !== locale && postTranslated(post, code)) ?? null;
  if (!postTranslated(post, locale)) return { kind: "untranslated", path, otherLocale: other };
  const author = post.authorSlug
    ? (catalogue.authors.find((item) => item.slug === post.authorSlug) ?? null)
    : null;
  return {
    kind: "article",
    path,
    post,
    card: toGuideCard(post, catalogue.authors, locale),
    author,
    headings: articleHeadings(post.body[locale]),
    faqs: post.faqs[locale].filter((faq) => faq.question.trim() && faq.answer.trim()),
    otherLocale: other,
  };
}

/**
 * An article while the Bangla site is off (issue 1435): a Bangla page with an English version goes
 * there (`redirect`, a locale-free path), a Bangla-only one stays readable, and an English article
 * links to no /bn. An English page "not translated yet" still links to its Bangla-only article.
 */
export function articleWithoutBangla<
  V extends Extract<ArticleView, { kind: "article" | "untranslated" }>,
>(view: V, locale: LocaleCode): { redirect: string } | V {
  if (locale === "bn" && view.otherLocale === "en") return { redirect: view.path };
  if (view.kind === "article" && view.otherLocale === "bn") return { ...view, otherLocale: null };
  return view;
}

/** BlogPosting JSON-LD. Dates are the ISO strings stored on the post. */
export function articleJsonLd(input: {
  headline: string;
  description: string;
  path: string;
  locale: LocaleCode;
  origin: string;
  publishedAt: string | null;
  updatedAt: string;
  authorName: string | null;
  authorSlug: string | null;
  image: string | null;
  publisher: string;
}): Record<string, unknown> {
  const page = localeUrl(input.path, input.locale, input.origin);
  const image =
    input.image && input.image.startsWith("http")
      ? input.image
      : input.image
        ? `${input.origin}${input.image}`
        : null;
  return {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: input.headline,
    ...(input.description ? { description: input.description } : {}),
    datePublished: input.publishedAt ?? input.updatedAt,
    dateModified: input.updatedAt,
    inLanguage: input.locale,
    mainEntityOfPage: page,
    url: page,
    author: {
      "@type": input.authorName ? "Person" : "Organization",
      name: input.authorName ?? input.publisher,
      ...(input.authorSlug
        ? { url: localeUrl(authorPath(input.authorSlug), input.locale, input.origin) }
        : {}),
    },
    publisher: { "@type": "Organization", name: input.publisher, url: input.origin },
    ...(image ? { image } : {}),
  };
}

export function shareUrls(pageUrl: string, title: string): { facebook: string; whatsapp: string } {
  return {
    facebook: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(pageUrl)}`,
    whatsapp: `https://wa.me/?text=${encodeURIComponent(`${title} ${pageUrl}`)}`,
  };
}
