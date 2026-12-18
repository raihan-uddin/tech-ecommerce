import { localeUrl } from "../../i18n/alternates.ts";
import { safePublicHref } from "./article.ts";
import { authorPath } from "./paths.ts";
import { localeText, postTranslated, sortPosts, toGuideCard, type GuideCard } from "./present.ts";
import type { CmsAuthor, CmsCatalogue, CmsImage, LocaleCode } from "./types.ts";

// The public author profile (issue 525). Pure: the route 404s on `off` and `missing`.
// Years of experience is not a field on the author, so the page does not show it.

const LOCALES: readonly LocaleCode[] = ["en", "bn"];

export type AuthorProfile = {
  path: string;
  author: CmsAuthor;
  posts: GuideCard[];
  role: string;
  bio: string;
  expertise: string[];
  howWeReview: string;
  social: { linkedin: string | null; youtube: string | null; x: string | null };
};

export type AuthorView =
  { kind: "off" } | { kind: "missing" } | ({ kind: "profile" } & AuthorProfile);

export function authorLocales(catalogue: CmsCatalogue, slug: string): LocaleCode[] {
  return LOCALES.filter((locale) =>
    catalogue.posts.some((post) => post.authorSlug === slug && postTranslated(post, locale)),
  );
}

export function authorView(
  catalogue: CmsCatalogue | null,
  slug: string,
  locale: LocaleCode,
): AuthorView {
  if (!catalogue) return { kind: "off" };
  const author = catalogue.authors.find((item) => item.slug === slug);
  if (!author) return { kind: "missing" };
  const posts = sortPosts(
    catalogue.posts.filter((post) => post.authorSlug === slug && postTranslated(post, locale)),
  ).map((post) => toGuideCard(post, catalogue.authors, locale));
  return {
    kind: "profile",
    path: authorPath(slug),
    author,
    posts,
    role: localeText(author.role, locale),
    bio: localeText(author.bio, locale),
    expertise: author.expertise[locale].map((tag) => tag.trim()).filter(Boolean),
    howWeReview: localeText(author.howWeReview, locale),
    social: {
      linkedin: safePublicHref(author.social.linkedin),
      youtube: safePublicHref(author.social.youtube),
      x: safePublicHref(author.social.x),
    },
  };
}

export function personJsonLd(input: {
  name: string;
  path: string;
  locale: LocaleCode;
  origin: string;
  jobTitle: string;
  image: CmsImage | null;
  sameAs: readonly string[];
  worksFor: string;
}): Record<string, unknown> {
  const image = input.image?.url ?? "";
  return {
    "@context": "https://schema.org",
    "@type": "Person",
    name: input.name,
    url: localeUrl(input.path, input.locale, input.origin),
    ...(input.jobTitle ? { jobTitle: input.jobTitle } : {}),
    ...(image ? { image: image.startsWith("http") ? image : `${input.origin}${image}` } : {}),
    ...(input.sameAs.length > 0 ? { sameAs: [...input.sameAs] } : {}),
    ...(input.worksFor ? { worksFor: { "@type": "Organization", name: input.worksFor } } : {}),
  };
}
