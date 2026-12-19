import "server-only";
import { unstable_cache } from "next/cache";
import { cache } from "react";
import type { Locale } from "next-intl";
import type { CategoryNode } from "../catalog/categories.ts";
import { href } from "../catalog/categories.ts";
import { guideCatalogue } from "./cms.ts";
import { cmsPages } from "./cms-pages.ts";
import { markdownPageSlugs, type MenuCatalogue } from "../cms/menu-target.ts";
import { presentMenu, type PresentedMenu, type StoredMenu } from "../cms/menu-view.ts";
import { cmsEnabled } from "../../payload/enabled.ts";
import { tags } from "./tags.ts";

// The published mega menu and footer (issue 533). A draft, a failed read, or an empty
// section leaves that part of the shell on the generated menu.

async function readMenu(): Promise<StoredMenu | null> {
  const { getPayload } = await import("payload");
  const { default: config } = await import("@payload-config");
  const payload = await getPayload({ config });
  const doc = await payload.findGlobal({
    slug: "menus",
    depth: 0,
    draft: false,
    overrideAccess: false,
    locale: "all",
  });
  return doc ?? null;
}

const readCached = unstable_cache(readMenu, ["cms-menus"], {
  tags: [tags.cmsMenus],
  revalidate: 600,
});

export const cmsMenuDocument = cache(async (): Promise<StoredMenu | null> => {
  if (!cmsEnabled()) return null;
  return readCached().catch((err: unknown) => {
    console.error("CMS menu read failed", err);
    return null;
  });
});

function indexOf(input: {
  categories: readonly CategoryNode[];
  brandHandles: readonly string[];
  storeSlugs: readonly string[];
  pages: Awaited<ReturnType<typeof cmsPages>>;
  guides: Awaited<ReturnType<typeof guideCatalogue>>;
}): MenuCatalogue {
  const categories = new Map<string, string>();
  const categoryPaths = new Set<string>();
  const walk = (nodes: readonly CategoryNode[]) => {
    for (const node of nodes) {
      categories.set(node.handle, node.path);
      categoryPaths.add(node.path);
      walk(node.children);
    }
  };
  walk(input.categories);
  const publishedPages = new Set<string>();
  const draftPages = new Set<string>();
  if (input.pages) {
    for (const [slug, status] of Object.entries(input.pages.status)) {
      if (status === "published") publishedPages.add(slug);
      else draftPages.add(slug);
    }
  }
  return {
    catalogue: true,
    categories,
    categoryPaths,
    brands: new Set(input.brandHandles),
    publishedPages,
    draftPages,
    markdownPages: markdownPageSlugs(),
    guides: new Set(input.guides?.posts.map((post) => post.slug) ?? []),
    authors: new Set(input.guides?.authors.map((author) => author.slug) ?? []),
    stores: new Set(input.storeSlugs),
    pagesKnown: input.pages !== null,
  };
}

export async function cmsNavigation(input: {
  locale: Locale;
  categories: readonly CategoryNode[];
  brandHandles: readonly string[];
  storeSlugs: readonly string[];
}): Promise<PresentedMenu | null> {
  const doc = await cmsMenuDocument();
  if (!doc) return null;
  const [pages, guides] = await Promise.all([cmsPages(), guideCatalogue()]);
  return presentMenu(doc, input.locale, indexOf({ ...input, pages, guides }), (path) =>
    href(path, input.locale),
  );
}
