// Whether a public info page comes from the CMS, the Markdown file, or nowhere (issue 530).
// A draft in the CMS is not public, even when the Markdown file is still in the repo.
// No CMS document at all (or the CMS switched off) keeps the file, so nothing breaks
// before staff publish.

import type { ContentDoc } from "../content-doc.ts";
import type { PageType } from "./info-pages.ts";

export type PagePresence = "off" | "missing" | "draft" | "published";

export interface CmsSection {
  heading: string;
  /** Markdown, still with {{placeholders}}. */
  body: string;
}

export interface CmsInShort {
  title: string;
  items: string[];
}

/** One language of a published page. Empty Bangla is "untranslated", not a copy of English. */
export interface CmsPageLocale {
  title: string;
  seoTitle: string;
  seoDescription: string;
  updatedLine: string;
  inShort: CmsInShort | null;
  sections: CmsSection[];
  /** Markdown outside the numbered sections (intro, about, FAQ). */
  body: string;
  pageType: PageType;
}

export type ResolvedContent =
  | { outcome: "not-found" }
  | { outcome: "redirect-en" }
  | { outcome: "shell" }
  | { outcome: "markdown"; doc: ContentDoc; indexable: boolean }
  | { outcome: "cms"; view: CmsPageLocale };

const SHELL = new Set(["track-order"]);

/** A ContentDoc for a published CMS page or the Markdown file. A draft is neither. */
export function asContentDoc(resolved: ResolvedContent): ContentDoc | undefined {
  if (resolved.outcome === "markdown") return resolved.doc;
  if (resolved.outcome !== "cms") return undefined;
  const view = resolved.view;
  return {
    title: view.title,
    status: "approved",
    body: view.body,
    ...(view.seoTitle ? { seoTitle: view.seoTitle } : {}),
    ...(view.seoDescription ? { seoDescription: view.seoDescription } : {}),
  };
}

/** The URL exists (or redirects to English). A CMS draft does not. */
export function showsPage(resolved: ResolvedContent): boolean {
  return resolved.outcome !== "not-found";
}

/**
 * `indexable` is the Markdown rule (status approved). The caller passes it so this stays pure.
 * `track-order` is the guest lookup: a CMS draft does not remove the form.
 */
export function resolvePage(input: {
  slug: string;
  locale: "en" | "bn";
  presence: PagePresence;
  markdown: ContentDoc | undefined;
  markdownEn: ContentDoc | undefined;
  /** Published CMS text for this language, when the document is published. */
  cms: CmsPageLocale | null;
  cmsEn: boolean;
  markdownIndexable: boolean;
}): ResolvedContent {
  const { slug, locale, presence, markdown, markdownEn, cms, cmsEn, markdownIndexable } = input;
  const shell = SHELL.has(slug);

  if (presence === "published") {
    if (cms?.title) return { outcome: "cms", view: cms };
    if (locale !== "en" && cmsEn) return { outcome: "redirect-en" };
    return { outcome: "not-found" };
  }
  if (presence === "draft" && !shell) return { outcome: "not-found" };

  if (markdown) return { outcome: "markdown", doc: markdown, indexable: markdownIndexable };
  if (locale !== "en" && markdownEn) return { outcome: "redirect-en" };
  if (shell) return { outcome: "shell" };
  return { outcome: "not-found" };
}
