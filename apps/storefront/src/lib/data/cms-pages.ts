import "server-only";
import { unstable_cache } from "next/cache";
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
import { cmsEnabled } from "../../payload/enabled.ts";
import { getContentDoc, type ContentSlug } from "../content.ts";
import { tags } from "./tags.ts";

// Published info pages (issue 530), read by `loadPageSnapshot` and cached under `cms:pages`.

async function readPages(): Promise<CmsPageSnapshot> {
  const { getPayload } = await import("payload");
  const { default: config } = await import("@payload-config");
  return loadPageSnapshot(await getPayload({ config }));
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
