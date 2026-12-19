import "server-only";
import { unstable_cache } from "next/cache";
import { cache } from "react";
import type { Locale } from "next-intl";
import { contentIndexable, type ContentDoc } from "../content-doc.ts";
import { mapPublishedPages, slugsOf, type MappedPage } from "../cms/page-map.ts";
import {
  resolvePage,
  type CmsPageLocale,
  type PagePresence,
  type ResolvedContent,
} from "../cms/page-source.ts";
import { cmsEnabled } from "../../payload/enabled.ts";
import { getContentDoc, type ContentSlug } from "../content.ts";
import { tags } from "./tags.ts";

// Published info pages (issue 530). The status list is slug-only, so a draft's text is
// never cached. overrideAccess is on for that list alone: anonymous read cannot see a
// draft, and "no row" must stay different from "draft" (the file is the fallback only
// when the CMS has no page). Published text uses the normal access check.

export interface CmsPageSnapshot {
  status: Record<string, "draft" | "published">;
  pages: MappedPage[];
}

async function readPages(): Promise<CmsPageSnapshot> {
  const { getPayload } = await import("payload");
  const { default: config } = await import("@payload-config");
  const payload = await getPayload({ config });
  const [published, all] = await Promise.all([
    payload.find({
      collection: "pages",
      depth: 0,
      draft: false,
      overrideAccess: false,
      locale: "all",
      limit: 100,
      pagination: false,
    }),
    payload.find({
      collection: "pages",
      depth: 0,
      draft: true,
      overrideAccess: true,
      locale: "en",
      limit: 100,
      pagination: false,
      select: { slug: true },
    }),
  ]);
  const publishedSlugs = new Set(mapPublishedPages(published.docs).map((page) => page.slug));
  const status: CmsPageSnapshot["status"] = {};
  for (const slug of slugsOf(all.docs)) {
    status[slug] = publishedSlugs.has(slug) ? "published" : "draft";
  }
  // A published row the access check returned is public even if the slug query missed it.
  for (const slug of publishedSlugs) status[slug] = "published";
  return { status, pages: mapPublishedPages(published.docs) };
}

const readCached = unstable_cache(readPages, ["cms-pages"], {
  tags: [tags.cmsPages],
  revalidate: 600,
});

export const cmsPages = cache(async (): Promise<CmsPageSnapshot | null> => {
  if (!cmsEnabled()) return null;
  return readCached().catch((err: unknown) => {
    console.error("CMS pages read failed", err);
    return null;
  });
});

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

/** Side-menu entries that would not 404. Drafts are left out. */
export async function contentNav(
  locale: Locale,
  slugs: readonly string[],
): Promise<{ slug: ContentSlug; title: string }[]> {
  const snap = await cmsPages();
  return slugs.flatMap((slug) => {
    const presence = presenceOf(snap, slug);
    if (presence === "draft") return [];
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

/**
 * Sitemap rows. "hide" = a CMS draft (the URL 404s). "fallback" = use the Markdown files.
 * Published pages are indexable in each language that has a title.
 */
export async function sitemapContentDocs(
  slug: ContentSlug,
): Promise<Partial<Record<Locale, ContentDoc | undefined>> | "hide" | "fallback"> {
  const snap = await cmsPages();
  const presence = presenceOf(snap, slug);
  if (presence === "off" || presence === "missing") return "fallback";
  if (presence === "draft") return "hide";
  const page = snap?.pages.find((item) => item.slug === slug);
  const doc = (view: CmsPageLocale | null | undefined): ContentDoc | undefined =>
    view?.title
      ? { title: view.title, status: "approved", body: view.body, seoTitle: view.seoTitle, seoDescription: view.seoDescription }
      : undefined;
  return { en: doc(page?.en), bn: doc(page?.bn) };
}
