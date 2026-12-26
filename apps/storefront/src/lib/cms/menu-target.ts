// Whether a menu link would 404 (issue 533). Pure: the caller supplies the catalogue.
// A category or brand the CMS cannot see is refused, not saved. A page unpublished after a
// publish is refused (`draftPages`); a never-published draft still has its Markdown file.
// A page with no CMS document still counts when this client's Markdown file exists.

import { type AdminText, bilingual } from "./admin-text.ts";
import { parseGuideType } from "./paths.ts";
import { INFO_PAGES, isInfoSlug } from "./info-pages.ts";
import { brandPath, brandsPath, routes } from "../routes.ts";

export type MenuLinkType = "category" | "brand" | "page" | "path";

export interface MenuLink {
  type: string;
  value: string;
}

export interface MenuCatalogue {
  /** False when category and brand lists could not be loaded. Those links are refused. */
  catalogue: boolean;
  /** Category handle → locale-free path. */
  categories: ReadonlyMap<string, string>;
  categoryPaths: ReadonlySet<string>;
  brands: ReadonlySet<string>;
  publishedPages: ReadonlySet<string>;
  draftPages: ReadonlySet<string>;
  /** Slugs whose Markdown file exists, so a missing CMS document is still a public page. */
  markdownPages: ReadonlySet<string>;
  guides: ReadonlySet<string>;
  authors: ReadonlySet<string>;
  stores: ReadonlySet<string>;
  /**
   * False when the page list could not be read. Info-page links are then kept: they were
   * checked on save, and a failed read must not wipe the menu.
   */
  pagesKnown: boolean;
}

export type MenuTargetResult = { ok: true; path: string } | { ok: false; message: AdminText };

export const CATALOGUE_UNREACHABLE = bilingual(
  "The catalogue is unreachable from the CMS, so this link cannot be checked. Use a page or an internal path such as /contact.",
  "CMS থেকে ক্যাটালগ পাওয়া যাচ্ছে না, তাই লিংকটি যাচাই করা যাচ্ছে না। কোনো পেজ বা /contact-এর মতো পাথ দিন।",
);

export const NOT_A_SHOP_PAGE = bilingual(
  "Choose one of the shop's pages.",
  "দোকানের পেজগুলো থেকে একটি বেছে নিন।",
);

const INFO_PATH = new Set(INFO_PAGES.map((page) => `/${page.slug}`));
const STATIC = new Set<string>([...Object.values(routes), brandsPath]);

export function emptyCatalogue(partial: Partial<MenuCatalogue> = {}): MenuCatalogue {
  return {
    catalogue: false,
    categories: new Map(),
    categoryPaths: new Set(),
    brands: new Set(),
    publishedPages: new Set(),
    draftPages: new Set(),
    markdownPages: new Set(),
    guides: new Set(),
    authors: new Set(),
    stores: new Set(),
    pagesKnown: true,
    ...partial,
  };
}

/** Slugs that have a Markdown file in the build (TN_CONTENT). */
export function markdownPageSlugs(): Set<string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(process.env.TN_CONTENT ?? "{}") as unknown;
  } catch {
    return new Set();
  }
  if (!parsed || typeof parsed !== "object") return new Set();
  const slugs = new Set<string>();
  for (const [slug, locales] of Object.entries(parsed)) {
    if (!locales || typeof locales !== "object") continue;
    const row = locales as { en?: unknown; bn?: unknown };
    if (row.en || row.bn) slugs.add(slug);
  }
  return slugs;
}

export function normalizeInternalPath(raw: string): { path: string } | { error: AdminText } {
  const value = raw.trim();
  if (value.includes("://") || value.startsWith("//")) {
    return {
      error: bilingual(
        "Links stay on this shop. Use a path that starts with /.",
        "লিংক এই দোকানের ভেতরেই হতে হবে। / দিয়ে শুরু পাথ দিন।",
      ),
    };
  }
  if (!value.startsWith("/"))
    return { error: bilingual("Use a path that starts with /.", "/ দিয়ে শুরু পাথ দিন।") };
  if (value.includes("?") || value.includes("#")) {
    return {
      error: bilingual(
        "Leave the query and the hash off the path.",
        "পাথ থেকে ? ও # এবং তার পরের অংশ বাদ দিন।",
      ),
    };
  }
  if (value.includes("\\") || value.includes("..")) {
    return {
      error: bilingual("That path is not a public page.", "এই পাথে সবার জন্য খোলা কোনো পেজ নেই।"),
    };
  }
  let path = value.length > 1 && value.endsWith("/") ? value.slice(0, -1) : value;
  const locale = /^\/(?:en|bn)(\/.*)?$/.exec(path);
  if (locale) path = locale[1] || "/";
  if (!/^\/(?:[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*)?$/.test(path)) {
    return {
      error: bilingual("That path is not a public page.", "এই পাথে সবার জন্য খোলা কোনো পেজ নেই।"),
    };
  }
  return { path };
}

function pagePublic(slug: string, index: MenuCatalogue): boolean {
  if (slug === "track-order") return true;
  if (!index.pagesKnown) return true;
  if (index.publishedPages.has(slug)) return true;
  if (index.draftPages.has(slug)) return false;
  return index.markdownPages.has(slug);
}

function missing(message: AdminText): MenuTargetResult {
  return { ok: false, message };
}

const notAPage = (path: string) =>
  missing(
    bilingual(
      `“${path}” is not a page on this shop, so that link would 404.`,
      `“${path}” এই দোকানের কোনো পেজ নয়, তাই লিংকে পেজ পাওয়া যাবে না।`,
    ),
  );

function checkPage(slug: string, index: MenuCatalogue): MenuTargetResult {
  if (!isInfoSlug(slug)) return missing(NOT_A_SHOP_PAGE);
  if (!pagePublic(slug, index)) {
    return missing(
      bilingual(
        `“${slug}” is not published, so that link would 404.`,
        `“${slug}” প্রকাশ করা হয়নি, তাই লিংকে পেজ পাওয়া যাবে না।`,
      ),
    );
  }
  return { ok: true, path: `/${slug}` };
}

function checkCategory(handle: string, index: MenuCatalogue): MenuTargetResult {
  if (!handle)
    return missing(bilingual("Choose where this link goes.", "লিংকটি কোথায় যাবে তা দিন।"));
  if (!index.catalogue) return missing(CATALOGUE_UNREACHABLE);
  const path = index.categories.get(handle);
  if (!path)
    return missing(
      bilingual(
        `There is no category “${handle}”, so that link would 404.`,
        `“${handle}” নামে কোনো ক্যাটাগরি নেই, তাই লিংকে পেজ পাওয়া যাবে না।`,
      ),
    );
  return { ok: true, path };
}

function checkBrand(handle: string, index: MenuCatalogue): MenuTargetResult {
  if (!handle)
    return missing(bilingual("Choose where this link goes.", "লিংকটি কোথায় যাবে তা দিন।"));
  if (!index.catalogue) return missing(CATALOGUE_UNREACHABLE);
  if (!index.brands.has(handle)) {
    return missing(
      bilingual(
        `There is no brand “${handle}”, so that link would 404.`,
        `“${handle}” নামে কোনো ব্র্যান্ড নেই, তাই লিংকে পেজ পাওয়া যাবে না।`,
      ),
    );
  }
  return { ok: true, path: brandPath(handle) };
}

function oneSegment(path: string, prefix: string): string | null {
  const rest = path.slice(prefix.length);
  if (!rest || rest.includes("/")) return null;
  return rest;
}

function checkPath(value: string, index: MenuCatalogue): MenuTargetResult {
  const norm = normalizeInternalPath(value);
  if ("error" in norm) return missing(norm.error);
  const path = norm.path;
  if (INFO_PATH.has(path)) return checkPage(path.slice(1), index);
  if (STATIC.has(path)) return { ok: true, path };
  if (path.startsWith("/guides/")) {
    const rest = path.slice("/guides/".length);
    if (rest.startsWith("type/")) {
      const type = rest.slice("type/".length);
      return parseGuideType(type) ? { ok: true, path } : notAPage(path);
    }
    const slug = oneSegment(path, "/guides/");
    if (!slug) return notAPage(path);
    if (index.guides.has(slug)) return { ok: true, path };
    return missing(
      bilingual(
        `“${path}” is not a published guide, so that link would 404.`,
        `“${path}” কোনো প্রকাশিত লেখার পেজ নয়, তাই লিংকে পেজ পাওয়া যাবে না।`,
      ),
    );
  }
  if (path.startsWith("/author/")) {
    const slug = oneSegment(path, "/author/");
    if (!slug) return notAPage(path);
    if (index.authors.has(slug)) return { ok: true, path };
    return missing(
      bilingual(
        `“${path}” is not a public author page, so that link would 404.`,
        `“${path}” ঠিকানায় কোনো লেখকের পেজ সবার জন্য খোলা নেই, তাই লিংকে পেজ পাওয়া যাবে না।`,
      ),
    );
  }
  if (path.startsWith("/brand/")) {
    const handle = oneSegment(path, "/brand/");
    if (!handle) return notAPage(path);
    return checkBrand(handle, index);
  }
  if (path.startsWith("/price-list/")) {
    const handle = oneSegment(path, "/price-list/");
    if (!handle) return notAPage(path);
    if (!index.catalogue) return missing(CATALOGUE_UNREACHABLE);
    if (!index.categories.has(handle)) {
      return missing(
        bilingual(
          `There is no category “${handle}”, so that link would 404.`,
          `“${handle}” নামে কোনো ক্যাটাগরি নেই, তাই লিংকে পেজ পাওয়া যাবে না।`,
        ),
      );
    }
    return { ok: true, path };
  }
  if (path.startsWith("/stores/")) {
    const slug = oneSegment(path, "/stores/");
    if (!slug) return notAPage(path);
    if (index.stores.has(slug)) return { ok: true, path };
    if (!index.catalogue) return missing(CATALOGUE_UNREACHABLE);
    return missing(
      bilingual(
        `There is no showroom “${slug}”, so that link would 404.`,
        `“${slug}” নামে কোনো শোরুম নেই, তাই লিংকে পেজ পাওয়া যাবে না।`,
      ),
    );
  }
  if (index.categoryPaths.has(path)) return { ok: true, path };
  if (!index.catalogue) return missing(CATALOGUE_UNREACHABLE);
  return notAPage(path);
}

/** Resolve a link to a locale-free path, or the sentence shown when the save is refused. */
export function checkMenuTarget(link: MenuLink, index: MenuCatalogue): MenuTargetResult {
  const type = link.type.trim();
  const value = link.value.trim();
  if (!type && !value)
    return missing(bilingual("Choose where this link goes.", "লিংকটি কোথায় যাবে তা দিন।"));
  if (type === "category") return checkCategory(value, index);
  if (type === "brand") return checkBrand(value, index);
  if (type === "page") return checkPage(value.replace(/^\//, ""), index);
  if (type === "path") return checkPath(value, index);
  return missing(
    bilingual(
      "Choose a category, a brand, a page, or an internal path.",
      "ক্যাটাগরি, ব্র্যান্ড, পেজ বা পাথ বেছে নিন।",
    ),
  );
}

/** Category, brand, and catalogue paths need Medusa. Pages and known routes do not. */
export function linkNeedsCatalogue(link: MenuLink): boolean {
  const type = link.type.trim();
  const value = link.value.trim();
  if (!value) return false;
  if (type === "category" || type === "brand") return true;
  if (type !== "path") return false;
  const norm = normalizeInternalPath(value);
  if ("error" in norm) return false;
  const path = norm.path;
  if (INFO_PATH.has(path) || STATIC.has(path)) return false;
  if (path.startsWith("/guides/") || path.startsWith("/author/")) return false;
  return true;
}
