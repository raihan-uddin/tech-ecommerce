// Small text helpers for CMS documents (issue 1303). Pure, so they are unit tested.

import { publicStaffName } from "@technova/clients/staff-name";
import { bilingual, say } from "../lib/cms/admin-text.ts";

/** What Payload gives a field check: the request carries the admin's language. */
type Options = { req?: Parameters<typeof say>[0] };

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

export function validateSlug(value: unknown, options?: Options): true | string {
  if (typeof value !== "string" || value === "")
    return say(options?.req, bilingual("Required", "এই ঘরটি পূরণ করুন"));
  return SLUG.test(value)
    ? true
    : say(
        options?.req,
        bilingual(
          "Use a-z, 0-9 and single hyphens only",
          "শুধু a-z, 0-9 ও হাইফেন (-) ব্যবহার করুন। পরপর দুটি হাইফেন দেবেন না।",
        ),
      );
}

/** A person's name customers read (an author): never empty, an email address or a user id. */
export function validatePublicName(value: unknown, options?: Options): true | string {
  if (publicStaffName(value)) return true;
  return say(
    options?.req,
    bilingual(
      "Enter the person's name, not an email address: customers see it",
      "ব্যক্তির নাম লিখুন, ইমেইল ঠিকানা নয়: গ্রাহকরা এটি দেখেন",
    ),
  );
}

/** `page` and `type` are listing routes under /guides, so a post cannot use them. */
const RESERVED_GUIDE_SLUGS = new Set(["page", "type"]);

export function validateGuideSlug(value: unknown, options?: Options): true | string {
  const base = validateSlug(value, options);
  if (base !== true) return base;
  return typeof value === "string" && RESERVED_GUIDE_SLUGS.has(value)
    ? say(
        options?.req,
        bilingual(
          `"${value}" is reserved for the guides listing`,
          `“${value}” স্লাগটি লেখার তালিকার পেজের জন্য রাখা আছে। অন্য স্লাগ দিন।`,
        ),
      )
    : true;
}

const NOT_HTTPS = bilingual("Use an https:// link", "https:// দিয়ে শুরু লিংক দিন");

/** Optional https link (social profiles): never javascript: or plain http. */
export function validateHttpsUrl(value: unknown, options?: Options): true | string {
  if (value === undefined || value === null || value === "") return true;
  try {
    return new URL(String(value)).protocol === "https:" ? true : say(options?.req, NOT_HTTPS);
  } catch {
    return say(options?.req, NOT_HTTPS);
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
