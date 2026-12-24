// Small text helpers for CMS documents (issue 1303). Pure, so they are unit tested.

import { publicStaffName } from "@technova/clients/staff-name";

/** A URL slug: lower-case Latin letters and digits joined by single hyphens. */
export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The slug for a title: anything that is not a Latin letter or digit becomes a hyphen. A Bangla
 * title gives "", so the editor types the slug (URLs stay Latin, docs/technical-seo-spec.md §2). */
export function slugify(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/, "");
}

export function validateSlug(value: unknown): true | string {
  if (typeof value !== "string" || value === "") return "Required";
  return SLUG.test(value) ? true : "Use a-z, 0-9 and single hyphens only";
}

/** A person's name customers read (an author): never empty, an email address or a user id. */
export function validatePublicName(
  value: unknown,
  { req }: { req?: { i18n?: { language?: string } } } = {},
): true | string {
  if (publicStaffName(value)) return true;
  return req?.i18n?.language?.startsWith("bn")
    ? "ব্যক্তির নাম লিখুন, ইমেইল ঠিকানা নয়: গ্রাহকরা এটি দেখেন"
    : "Enter the person's name, not an email address: customers see it";
}

/** `page` and `type` are listing routes under /guides, so a post cannot use them. */
const RESERVED_GUIDE_SLUGS = new Set(["page", "type"]);

export function validateGuideSlug(value: unknown): true | string {
  const base = validateSlug(value);
  if (base !== true) return base;
  return typeof value === "string" && RESERVED_GUIDE_SLUGS.has(value)
    ? `"${value}" is reserved for the guides listing`
    : true;
}

/** Optional https link (social profiles): never javascript: or plain http. */
export function validateHttpsUrl(value: unknown): true | string {
  if (value === undefined || value === null || value === "") return true;
  try {
    return new URL(String(value)).protocol === "https:" ? true : "Use an https:// link";
  } catch {
    return "Use an https:// link";
  }
}

type LexicalNode = { text?: unknown; children?: unknown };

/** The plain text of a Lexical rich-text value (text nodes only). */
export function richTextPlain(value: unknown): string {
  const parts: string[] = [];
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const { text, children } = node as LexicalNode;
    if (typeof text === "string") parts.push(text);
    if (Array.isArray(children)) children.forEach(walk);
  };
  walk((value as { root?: unknown } | null)?.root);
  return parts.join(" ");
}

/** Reading speed for the "N min read" line: ~200 words a minute, at least 1 minute for any text. */
const WORDS_PER_MINUTE = 200;

export function readingMinutes(text: string): number {
  const words = text.split(/\s+/).filter(Boolean).length;
  return words === 0 ? 0 : Math.max(1, Math.round(words / WORDS_PER_MINUTE));
}
