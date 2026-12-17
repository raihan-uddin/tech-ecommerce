// Public shape of a published guide (issues 519, 522, 525). Both languages are stored
// together so one cached read can build /guides and /bn/guides.

export const GUIDE_TYPES = [
  "buying-guide",
  "comparison",
  "review",
  "how-to",
  "tech-news",
  "deals",
  "methodology",
] as const;

export type GuideType = (typeof GUIDE_TYPES)[number];

/** Cards under the hero on /guides. The hero is extra. */
export const GUIDE_PAGE_SIZE = 6;

export type LocaleCode = "en" | "bn";

export type Localized<T> = Record<LocaleCode, T>;

export type CmsImage = {
  url: string;
  alt: Localized<string>;
  width: number | null;
  height: number | null;
};

export type CmsFaq = { question: string; answer: string };

export type CmsPost = {
  slug: string;
  type: GuideType;
  featured: boolean;
  publishedAt: string | null;
  /** `contentUpdatedAt`: the date readers see. */
  updatedAt: string;
  authorSlug: string | null;
  authorName: string | null;
  title: Localized<string>;
  excerpt: Localized<string>;
  readingMinutes: Localized<number>;
  /** Plain text of the body, used to decide whether a language is published. */
  bodyText: Localized<string>;
  /** Lexical JSON per language. Rendered only on the article page. */
  body: Localized<unknown>;
  faqs: Localized<CmsFaq[]>;
  seoTitle: Localized<string>;
  seoDescription: Localized<string>;
  relatedHandles: string[];
  cover: CmsImage | null;
  shareImage: Localized<CmsImage | null>;
};

export type CmsAuthor = {
  slug: string;
  name: string;
  photo: CmsImage | null;
  role: Localized<string>;
  bio: Localized<string>;
  expertise: Localized<string[]>;
  howWeReview: Localized<string>;
  productsTested: number;
  questionsAnswered: number;
  social: { linkedin: string | null; youtube: string | null; x: string | null };
};

export type CmsCatalogue = { posts: CmsPost[]; authors: CmsAuthor[] };
