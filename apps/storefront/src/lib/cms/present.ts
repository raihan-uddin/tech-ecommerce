import { readingMinutes } from "../../payload/text.ts";
import type { KnownGuides } from "../known-slugs.ts";
import { guidesListPath } from "./paths.ts";
import {
  GUIDE_PAGE_SIZE,
  GUIDE_TYPES,
  type CmsAuthor,
  type CmsCatalogue,
  type CmsImage,
  type CmsPost,
  type GuideType,
  type LocaleCode,
  type Localized,
} from "./types.ts";

export type GuidePicture = {
  url: string;
  alt: string;
  width: number | null;
  height: number | null;
};

export type GuideCard = {
  slug: string;
  path: string;
  type: GuideType;
  title: string;
  excerpt: string;
  minutes: number;
  updatedAt: string;
  authorName: string | null;
  authorSlug: string | null;
  image: GuidePicture | null;
};

export type GuideChip = {
  type: GuideType | "all";
  path: string;
  /** Null on All: Figma shows a count on every other chip. */
  count: number | null;
  current: boolean;
};

export type GuidesListView = {
  kind: "list";
  path: string;
  filter: GuideType | "all";
  page: number;
  pages: number;
  featured: GuideCard | null;
  cards: GuideCard[];
  chips: GuideChip[];
  previousPath: string | null;
  nextPath: string | null;
};

export type GuidesView =
  | { kind: "off" }
  | { kind: "missing" }
  | { kind: "empty"; path: string; chips: GuideChip[] }
  | GuidesListView;

export function localeText(value: Localized<string>, locale: LocaleCode): string {
  return value[locale].trim();
}

/** A language is public only when that language has a title and a body. */
export function postTranslated(post: CmsPost, locale: LocaleCode): boolean {
  return localeText(post.title, locale) !== "" && localeText(post.bodyText, locale) !== "";
}

function stamp(iso: string): number {
  const n = Date.parse(iso);
  return Number.isNaN(n) ? 0 : n;
}

export function sortPosts(posts: readonly CmsPost[]): CmsPost[] {
  return [...posts].sort(
    (a, b) => stamp(b.updatedAt) - stamp(a.updatedAt) || a.slug.localeCompare(b.slug),
  );
}

function picture(image: CmsImage | null, locale: LocaleCode): GuidePicture | null {
  if (!image) return null;
  const alt = image.alt[locale].trim() || image.alt[locale === "en" ? "bn" : "en"].trim();
  return { url: image.url, alt, width: image.width, height: image.height };
}

function authorName(post: CmsPost, authors: readonly CmsAuthor[]): string | null {
  const known = post.authorSlug
    ? authors.find((author) => author.slug === post.authorSlug)
    : undefined;
  const name = known?.name ?? post.authorName ?? "";
  return name.trim() || null;
}

export function toGuideCard(
  post: CmsPost,
  authors: readonly CmsAuthor[],
  locale: LocaleCode,
): GuideCard {
  const stored = post.readingMinutes[locale];
  const minutes = stored > 0 ? stored : readingMinutes(localeText(post.bodyText, locale));
  return {
    slug: post.slug,
    path: `/guides/${post.slug}`,
    type: post.type,
    title: localeText(post.title, locale),
    excerpt: localeText(post.excerpt, locale),
    minutes,
    updatedAt: post.updatedAt,
    authorName: authorName(post, authors),
    authorSlug: post.authorSlug,
    image: picture(post.cover, locale),
  };
}

function chips(
  posts: readonly CmsPost[],
  locale: LocaleCode,
  filter: GuideType | "all",
): GuideChip[] {
  const counts = new Map<GuideType, number>();
  for (const post of posts) {
    if (!postTranslated(post, locale)) continue;
    counts.set(post.type, (counts.get(post.type) ?? 0) + 1);
  }
  return [
    { type: "all", path: guidesListPath("all", 1), count: null, current: filter === "all" },
    ...GUIDE_TYPES.flatMap((type) => {
      const count = counts.get(type) ?? 0;
      if (count === 0) return [];
      return [{ type, path: guidesListPath(type, 1), count, current: filter === type }];
    }),
  ];
}

function pickHero(posts: readonly CmsPost[]): CmsPost | null {
  if (posts.length === 0) return null;
  const flagged = posts.filter((post) => post.featured);
  return sortPosts(flagged.length > 0 ? flagged : posts)[0] ?? null;
}

/**
 * The listing for one language, filter and page. `off` when the CMS returned nothing
 * (the route 404s). `missing` is a filter or page with no cards (also a 404). `empty`
 * is the hub with no published articles in this language (200, noindex).
 * The hero is the newest featured article, or the newest article, and only on page 1.
 */
export function guidesView(
  catalogue: CmsCatalogue | null,
  locale: LocaleCode,
  filter: GuideType | "all",
  page: number,
): GuidesView {
  if (!catalogue) return { kind: "off" };
  if (page < 1) return { kind: "missing" };
  const visible = catalogue.posts.filter((post) => postTranslated(post, locale));
  const filtered = filter === "all" ? visible : visible.filter((post) => post.type === filter);
  const chipRow = chips(catalogue.posts, locale, filter);
  if (filtered.length === 0) {
    if (filter === "all" && page === 1) return { kind: "empty", path: "/guides", chips: chipRow };
    return { kind: "missing" };
  }
  const hero = pickHero(filtered);
  const grid = sortPosts(filtered.filter((post) => post.slug !== hero?.slug));
  const pages = Math.max(1, Math.ceil(grid.length / GUIDE_PAGE_SIZE));
  if (page > pages) return { kind: "missing" };
  const start = (page - 1) * GUIDE_PAGE_SIZE;
  return {
    kind: "list",
    path: guidesListPath(filter, page),
    filter,
    page,
    pages,
    featured: page === 1 && hero ? toGuideCard(hero, catalogue.authors, locale) : null,
    cards: grid
      .slice(start, start + GUIDE_PAGE_SIZE)
      .map((post) => toGuideCard(post, catalogue.authors, locale)),
    chips: chipRow,
    previousPath: page > 1 ? guidesListPath(filter, page - 1) : null,
    nextPath: page < pages ? guidesListPath(filter, page + 1) : null,
  };
}

/**
 * The proxy's known guide paths (lib/known-slugs.ts, issue 1484): every post and author slug (a
 * locale without the post shows a "not translated" page, not a 404) and each listing's page count,
 * the most of any locale.
 */
export function knownGuidesOf(catalogue: CmsCatalogue): KnownGuides {
  const pages = new Map<string, number>();
  for (const filter of ["all", ...GUIDE_TYPES] as const) {
    for (const locale of ["en", "bn"] as const) {
      const view = guidesView(catalogue, locale, filter, 1);
      if (view.kind === "list") pages.set(filter, Math.max(pages.get(filter) ?? 0, view.pages));
    }
  }
  return {
    guides: new Set(catalogue.posts.map((post) => post.slug)),
    authors: new Set(catalogue.authors.map((author) => author.slug)),
    pages,
  };
}

/** Locales whose same filter and page has articles, for hreflang. An empty hub is left out. */
export function guideHreflangLocales(
  catalogue: CmsCatalogue | null,
  filter: GuideType | "all",
  page: number,
  locales: readonly LocaleCode[],
): LocaleCode[] {
  if (!catalogue) return [];
  return locales.filter((locale) => guidesView(catalogue, locale, filter, page).kind === "list");
}

/** Newest published articles in this language, hero included. The home teasers use this. */
export function newestGuides(
  catalogue: CmsCatalogue | null,
  locale: LocaleCode,
  limit: number,
): GuideCard[] {
  if (!catalogue || limit < 1) return [];
  return sortPosts(catalogue.posts.filter((post) => postTranslated(post, locale)))
    .slice(0, limit)
    .map((post) => toGuideCard(post, catalogue.authors, locale));
}
