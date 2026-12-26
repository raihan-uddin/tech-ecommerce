import { richTextPlain, SLUG } from "../../payload/text.ts";
import { publicStaffName } from "@technova/clients/staff-name";
import { allowedMediaUrl } from "./media-url.ts";
import {
  GUIDE_TYPES,
  type CmsAuthor,
  type CmsCatalogue,
  type CmsFaq,
  type CmsImage,
  type CmsPost,
  type GuideType,
  type LocaleCode,
  type Localized,
} from "./types.ts";

const LOCALES: readonly LocaleCode[] = ["en", "bn"];
const TYPES: ReadonlySet<string> = new Set(GUIDE_TYPES);

const empty = <T>(blank: T): Localized<T> => ({ en: blank, bn: blank });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Locale `"all"` returns `{ en, bn }`. A single string is English. Bangla is never copied from English. */
function localizedString(value: unknown): Localized<string> {
  if (typeof value === "string") return { en: value, bn: "" };
  if (!isRecord(value)) return empty("");
  return {
    en: typeof value.en === "string" ? value.en : "",
    bn: typeof value.bn === "string" ? value.bn : "",
  };
}

function localizedNumber(value: unknown): Localized<number> {
  if (typeof value === "number" && Number.isFinite(value)) return { en: value, bn: 0 };
  if (!isRecord(value)) return empty(0);
  const pick = (locale: LocaleCode) =>
    typeof value[locale] === "number" && Number.isFinite(value[locale])
      ? (value[locale] as number)
      : 0;
  return { en: pick("en"), bn: pick("bn") };
}

/** A Lexical document has `root`. A locale map has `en` / `bn` and no `root`. */
function localizedValue(value: unknown): Localized<unknown> {
  if (isRecord(value) && !("root" in value) && ("en" in value || "bn" in value)) {
    return { en: value.en ?? null, bn: value.bn ?? null };
  }
  return { en: value ?? null, bn: null };
}

function mapImage(value: unknown): CmsImage | null {
  if (!isRecord(value) || typeof value.url !== "string" || !allowedMediaUrl(value.url)) return null;
  const width = typeof value.width === "number" ? value.width : null;
  const height = typeof value.height === "number" ? value.height : null;
  return { url: value.url, alt: localizedString(value.alt), width, height };
}

function localizedImage(value: unknown): Localized<CmsImage | null> {
  if (isRecord(value) && !("url" in value) && ("en" in value || "bn" in value)) {
    return { en: mapImage(value.en), bn: mapImage(value.bn) };
  }
  return { en: mapImage(value), bn: null };
}

function faqsOf(value: unknown): Localized<CmsFaq[]> {
  const list = (raw: unknown): CmsFaq[] => {
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((item) => {
      if (!isRecord(item)) return [];
      const question = typeof item.question === "string" ? item.question.trim() : "";
      const answer = typeof item.answer === "string" ? item.answer.trim() : "";
      return question && answer ? [{ question, answer }] : [];
    });
  };
  if (isRecord(value) && (Array.isArray(value.en) || Array.isArray(value.bn))) {
    return { en: list(value.en), bn: list(value.bn) };
  }
  return { en: list(value), bn: [] };
}

function handlesOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const handle = typeof item === "string" ? item : isRecord(item) ? item.handle : null;
    return typeof handle === "string" && SLUG.test(handle) ? [handle] : [];
  });
}

function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string" || value === "") return null;
  try {
    return new URL(value).protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

function dateOf(value: unknown): string | null {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) return null;
  return value;
}

/**
 * One Payload document (locale `"all"`, or a plain fixture) into a post.
 * Drafts and reserved listing slugs are dropped. Returns null when the row cannot be shown.
 */
export function mapPost(raw: unknown): CmsPost | null {
  if (!isRecord(raw)) return null;
  if ("_status" in raw && raw._status !== "published") return null;
  const slug = typeof raw.slug === "string" ? raw.slug : "";
  if (!SLUG.test(slug) || slug === "page" || slug === "type") return null;
  if (typeof raw.type !== "string" || !TYPES.has(raw.type)) return null;
  // An author whose name cannot be shown (an email, issue 1736) reads as no author at all.
  const authorName = isRecord(raw.author) ? publicStaffName(raw.author.name) : null;
  const author = isRecord(raw.author) && authorName ? raw.author : null;
  const body = localizedValue(raw.body);
  const updatedAt =
    dateOf(raw.contentUpdatedAt) ?? dateOf(raw.updatedAt) ?? dateOf(raw.publishedAt);
  if (!updatedAt) return null;
  const seo = isRecord(raw.seo) ? raw.seo : {};
  return {
    slug,
    type: raw.type as GuideType,
    featured: raw.featured === true,
    publishedAt: dateOf(raw.publishedAt),
    updatedAt,
    authorSlug: author && typeof author.slug === "string" ? author.slug : null,
    authorName,
    title: localizedString(raw.title),
    excerpt: localizedString(raw.shortAnswer),
    readingMinutes: localizedNumber(raw.readingTime),
    bodyText: { en: richTextPlain(body.en), bn: richTextPlain(body.bn) },
    body,
    faqs: faqsOf(raw.faqs),
    seoTitle: localizedString(seo.title),
    seoDescription: localizedString(seo.description),
    relatedHandles: handlesOf(raw.relatedProducts),
    cover: mapImage(raw.coverImage),
    shareImage: localizedImage(seo.image),
  };
}

function tagsOf(value: unknown): Localized<string[]> {
  if (!Array.isArray(value)) return empty([]);
  const out = empty<string[]>([]);
  for (const item of value) {
    if (!isRecord(item)) continue;
    const tag = item.tag;
    if (typeof tag === "string") {
      if (tag.trim()) out.en.push(tag.trim());
      continue;
    }
    if (!isRecord(tag)) continue;
    for (const locale of LOCALES) {
      const text = tag[locale];
      if (typeof text === "string" && text.trim()) out[locale].push(text.trim());
    }
  }
  return out;
}

export function mapAuthor(raw: unknown): CmsAuthor | null {
  if (!isRecord(raw)) return null;
  const slug = typeof raw.slug === "string" ? raw.slug : "";
  const name = publicStaffName(raw.name);
  if (!SLUG.test(slug) || !name) return null;
  const social = isRecord(raw.social) ? raw.social : {};
  const count = (value: unknown) => (typeof value === "number" && value >= 0 ? value : 0);
  return {
    slug,
    name,
    photo: mapImage(raw.photo),
    role: localizedString(raw.role),
    bio: localizedString(raw.bio),
    expertise: tagsOf(raw.expertise),
    howWeReview: localizedString(raw.howWeReview),
    productsTested: count(raw.productsTested),
    questionsAnswered: count(raw.questionsAnswered),
    social: {
      linkedin: httpsUrl(social.linkedin),
      youtube: httpsUrl(social.youtube),
      x: httpsUrl(social.x),
    },
  };
}

export function mapCatalogue(posts: readonly unknown[], authors: readonly unknown[]): CmsCatalogue {
  return {
    posts: posts.flatMap((doc) => {
      const post = mapPost(doc);
      return post ? [post] : [];
    }),
    authors: authors.flatMap((doc) => {
      const author = mapAuthor(doc);
      return author ? [author] : [];
    }),
  };
}
