import "server-only";
import { cache } from "react";
import type { Locale } from "next-intl";
import { contentIndexable, type ContentDoc } from "../content-doc.ts";
import type { MappedPage } from "../cms/page-map.ts";
import { loadPageSnapshot, type CmsPageSnapshot } from "../cms/page-snapshot.ts";
import {
  resolvePage,
  sitemapRule,
  type CmsPageLocale,
  type PagePresence,
  type ResolvedContent,
} from "../cms/page-source.ts";
import {
  deployedUnpublished,
  getContentDoc,
  hasContentPage,
  type ContentSlug,
} from "../content.ts";
import { CmsUnreadable, cmsReader } from "./cms-read.ts";
import { tags } from "./tags.ts";

// Published info pages (issue 530), read by `loadPageSnapshot` and cached under `cms:pages`.

/** Throws `CmsUnreadable`: an info page then keeps its last rendered copy, and the sitemap too. */
export const cmsPages = cache(cmsReader<CmsPageSnapshot>(tags.cmsPages, loadPageSnapshot));

function presenceOf(snap: CmsPageSnapshot | null, slug: string): PagePresence {
  if (!snap) return "off";
  return snap.status[slug] ?? "missing";
}

function localeOf(page: MappedPage | undefined, locale: "en" | "bn"): CmsPageLocale | null {
  return page?.[locale] ?? null;
}

export async function resolveContentPage(
  slug: ContentSlug,
  locale: Locale,
): Promise<ResolvedContent> {
  const snap = await cmsPages();
  const page = snap?.pages.find((item) => item.slug === slug);
  const markdown = getContentDoc(slug, locale);
  return resolvePage({
    slug,
    locale,
    presence: presenceOf(snap, slug),
    markdown,
    markdownEn: getContentDoc(slug, "en"),
    cms: localeOf(page, locale),
    cmsEn: !!page?.en?.title,
    markdownIndexable: contentIndexable(markdown),
  });
}

/** Side-menu entries that would not 404. Unpublished pages are left out. */
export async function contentNav(
  locale: Locale,
  slugs: readonly string[],
): Promise<{ slug: ContentSlug; title: string }[]> {
  const snap = await cmsPages();
  return slugs.flatMap((slug) => {
    const presence = presenceOf(snap, slug);
    if (presence === "unpublished") return [];
    if (presence === "published") {
      const title = localeOf(
        snap?.pages.find((item) => item.slug === slug),
        locale,
      )?.title;
      return title ? [{ slug: slug as ContentSlug, title }] : [];
    }
    const doc = getContentDoc(slug as ContentSlug, locale);
    return doc ? [{ slug: slug as ContentSlug, title: doc.title }] : [];
  });
}

/** Info pages that staff unpublished: header, menus and footer leave them out (issue 1893), links
 * in texts too (issue 1981). While the shop does not read the CMS, the list of the last deploy.
 * None while the CMS cannot be read: a link too many is better than a shop without a page frame. */
export async function unpublishedPages(): Promise<readonly string[]> {
  const snap = await cmsPages().catch((err: unknown) => {
    if (err instanceof CmsUnreadable) return null;
    throw err;
  });
  if (!snap) return deployedUnpublished();
  // /track-order always exists: it carries the guest order lookup (issue 710).
  return Object.entries(snap.status).flatMap(([slug, status]) =>
    status === "unpublished" && slug !== "track-order" ? [slug] : [],
  );
}

/** Whether to link to an info page in `locale`: the shop has it and staff did not unpublish it. */
export async function linkablePages(locale: Locale): Promise<(slug: ContentSlug) => boolean> {
  const hidden = await unpublishedPages();
  return (slug) => hasContentPage(slug, locale) && !hidden.includes(slug);
}

/** For a page that only quotes an info page (the home page): it goes on without it. */
export async function quotedContentPage(
  slug: ContentSlug,
  locale: Locale,
): Promise<ResolvedContent> {
  return resolveContentPage(slug, locale).catch((err: unknown) => {
    if (err instanceof CmsUnreadable) return { outcome: "not-found" as const };
    throw err;
  });
}

/**
 * Sitemap rows, by the page's own rule (`sitemapRule`): "hide" = unpublished after a publish
 * (the URL 404s); "fallback" = no CMS page or never published, use the Markdown files.
 * Published pages are indexable in each language that has a title.
 */
export async function sitemapContentDocs(
  slug: ContentSlug,
): Promise<Partial<Record<Locale, ContentDoc | undefined>> | "hide" | "fallback"> {
  const snap = await cmsPages();
  const rule = sitemapRule(presenceOf(snap, slug));
  if (rule !== "cms") return rule;
  const page = snap?.pages.find((item) => item.slug === slug);
  const doc = (view: CmsPageLocale | null | undefined): ContentDoc | undefined =>
    view?.title
      ? {
          title: view.title,
          status: "approved",
          body: view.body,
          updatedAt: page?.updatedAt,
          seoTitle: view.seoTitle,
          seoDescription: view.seoDescription,
        }
      : undefined;
  return { en: doc(page?.en), bn: doc(page?.bn) };
}
