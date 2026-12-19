// Payload's locale "all" shape → the public page view (issue 530). Draft bodies never
// come through here: the loader only passes documents the access check already published.

import { PAGE_TYPES, type PageType } from "./info-pages.ts";
import type { CmsInShort, CmsPageLocale, CmsSection } from "./page-source.ts";

export interface MappedPage {
  slug: string;
  en: CmsPageLocale | null;
  bn: CmsPageLocale | null;
}

const TYPES: ReadonlySet<string> = new Set(PAGE_TYPES);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function localizedString(value: unknown, locale: "en" | "bn"): string {
  if (typeof value === "string") return locale === "en" ? value : "";
  if (!isRecord(value)) return "";
  return typeof value[locale] === "string" ? value[locale] : "";
}

function blockList(value: unknown, locale: "en" | "bn"): unknown[] {
  if (Array.isArray(value)) return locale === "en" ? value : [];
  if (isRecord(value) && Array.isArray(value[locale])) return value[locale];
  return [];
}

function inShortOf(block: Record<string, unknown>): CmsInShort | null {
  const title = typeof block.title === "string" ? block.title.trim() : "";
  const items = Array.isArray(block.items)
    ? block.items.flatMap((item) => {
        if (!isRecord(item) || typeof item.text !== "string") return [];
        const text = item.text.trim();
        return text ? [text] : [];
      })
    : [];
  if (!title || !items.length) return null;
  return { title, items };
}

function sectionsOf(blocks: unknown[]): { inShort: CmsInShort | null; sections: CmsSection[] } {
  let inShort: CmsInShort | null = null;
  const sections: CmsSection[] = [];
  for (const block of blocks) {
    if (!isRecord(block)) continue;
    if (block.blockType === "inShort" && !inShort) inShort = inShortOf(block);
    if (block.blockType === "section") {
      const heading = typeof block.heading === "string" ? block.heading.trim() : "";
      const body = typeof block.body === "string" ? block.body.trim() : "";
      if (heading && body) sections.push({ heading: heading.replace(/^\d+\.\s+/, ""), body });
    }
  }
  return { inShort, sections };
}

function oneLocale(doc: Record<string, unknown>, locale: "en" | "bn"): CmsPageLocale | null {
  const title = localizedString(doc.title, locale).trim();
  if (!title) return null;
  const pageType = TYPES.has(String(doc.pageType)) ? (doc.pageType as PageType) : "info";
  const seo = isRecord(doc.seo) ? doc.seo : {};
  const { inShort, sections } = sectionsOf(blockList(doc.layout, locale));
  return {
    title,
    seoTitle: localizedString(seo.title, locale).trim(),
    seoDescription: localizedString(seo.description, locale).trim(),
    updatedLine: localizedString(doc.updatedLine, locale).trim(),
    inShort,
    sections,
    body: localizedString(doc.body, locale).trim(),
    pageType,
  };
}

/** Published Payload documents (locale "all") as public pages. A bad row is skipped. */
export function mapPublishedPages(docs: readonly unknown[]): MappedPage[] {
  return docs.flatMap((doc) => {
    if (!isRecord(doc) || typeof doc.slug !== "string" || !doc.slug) return [];
    return [{ slug: doc.slug, en: oneLocale(doc, "en"), bn: oneLocale(doc, "bn") }];
  });
}

/** Slugs present as drafts or published. Only the slug is kept. */
export function slugsOf(docs: readonly unknown[]): string[] {
  return docs.flatMap((doc) =>
    isRecord(doc) && typeof doc.slug === "string" && doc.slug ? [doc.slug] : [],
  );
}
