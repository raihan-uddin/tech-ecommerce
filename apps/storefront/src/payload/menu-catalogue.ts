// The lists a menu save is checked against (issue 533). Pages and guides come from this
// database. Categories, brands and the showroom come from Medusa, which the CMS container
// cannot reach: those links are then refused instead of saved.

import type { PayloadRequest } from "payload";
import { loadPageSnapshot } from "../lib/cms/page-snapshot.ts";
import {
  emptyCatalogue,
  linkNeedsCatalogue,
  markdownPageSlugs,
  type MenuCatalogue,
  type MenuLink,
} from "../lib/cms/menu-target.ts";

const TIMEOUT_MS = 1500;

function isCatalogue(value: unknown): value is MenuCatalogue {
  return (
    !!value &&
    typeof value === "object" &&
    "catalogue" in value &&
    typeof value.catalogue === "boolean" &&
    "categories" in value &&
    value.categories instanceof Map
  );
}

function slugsOf(docs: unknown[]): Set<string> {
  const slugs = new Set<string>();
  for (const doc of docs) {
    if (
      doc &&
      typeof doc === "object" &&
      "slug" in doc &&
      typeof doc.slug === "string" &&
      doc.slug
    ) {
      slugs.add(doc.slug);
    }
  }
  return slugs;
}

async function pagesAndGuides(req: PayloadRequest): Promise<MenuCatalogue> {
  const find = {
    depth: 0 as const,
    overrideAccess: true,
    pagination: false as const,
    select: { slug: true },
  };
  const [pages, guides, authors] = await Promise.all([
    loadPageSnapshot(req.payload),
    req.payload.find({
      ...find,
      collection: "posts",
      draft: false,
      limit: 200,
      where: { _status: { equals: "published" } },
    }),
    req.payload.find({ ...find, collection: "authors", limit: 100 }),
  ]);
  // Same rule as the shop (review H1): a page never published still shows its Markdown file;
  // only one unpublished after a publish 404s.
  const publishedPages = new Set<string>();
  const draftPages = new Set<string>();
  for (const [slug, status] of Object.entries(pages.status)) {
    (status === "published" ? publishedPages : draftPages).add(slug);
  }
  return emptyCatalogue({
    publishedPages,
    draftPages,
    markdownPages: markdownPageSlugs(),
    guides: slugsOf(guides.docs),
    authors: slugsOf(authors.docs),
    pagesKnown: true,
  });
}

interface CategoryRow {
  id?: unknown;
  handle?: unknown;
  parent_category_id?: unknown;
}

function categoryIndex(rows: CategoryRow[]): Pick<MenuCatalogue, "categories" | "categoryPaths"> {
  const list = rows.flatMap((row) => {
    if (typeof row.handle !== "string" || typeof row.id !== "string") return [];
    const parent = typeof row.parent_category_id === "string" ? row.parent_category_id : null;
    return [{ id: row.id, handle: row.handle, parent }];
  });
  const byId = new Map(list.map((row) => [row.id, row]));
  const categories = new Map<string, string>();
  const categoryPaths = new Set<string>();
  for (const row of list) {
    if (row.parent) continue;
    const path = `/${row.handle}`;
    categories.set(row.handle, path);
    categoryPaths.add(path);
  }
  for (const row of list) {
    if (!row.parent) continue;
    const parent = byId.get(row.parent);
    if (!parent || parent.parent) continue;
    const path = `/${parent.handle}/${row.handle}`;
    categories.set(row.handle, path);
    categoryPaths.add(path);
  }
  return { categories, categoryPaths };
}

/** Same rule as `slugFromAddress` in lib/showrooms.ts. Inlined so this file stays off the server-only graph. */
function addressSlug(lines: { area?: string; city?: string } | undefined): string {
  const slugify = (value: string) =>
    value
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  return slugify(lines?.area ?? "") || slugify(lines?.city ?? "") || "showroom";
}

function storeSlug(body: unknown): string | null {
  const business = (
    body as { business?: { address?: { en?: { area?: string; city?: string; street?: string } } } }
  )?.business;
  const en = business?.address?.en;
  if (!en) return null;
  const has = [en.area, en.city, en.street].some((line) => typeof line === "string" && line.trim());
  if (!has) return null;
  return addressSlug(en);
}

async function fetchCatalogue(): Promise<Pick<
  MenuCatalogue,
  "categories" | "categoryPaths" | "brands" | "stores"
> | null> {
  const base = process.env.MEDUSA_BACKEND_URL?.replace(/\/$/, "");
  if (!base) return null;
  const headers: Record<string, string> = {};
  const key = process.env.MEDUSA_PUBLISHABLE_KEY;
  if (key) headers["x-publishable-api-key"] = key;
  const get = (path: string) =>
    fetch(`${base}${path}`, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  try {
    const [categoryRows, brandRows, businessRes] = await Promise.all([
      everyRow<CategoryRow>(
        get,
        "/store/product-categories?fields=id,handle,parent_category_id",
        "product_categories",
      ),
      everyRow<{ handle?: unknown }>(get, "/store/brands?", "brands"),
      get("/store/settings/business"),
    ]);
    if (!categoryRows || !brandRows) return null;
    const brands = new Set<string>();
    for (const brand of brandRows) {
      if (typeof brand.handle === "string" && brand.handle) brands.add(brand.handle);
    }
    const stores = new Set<string>();
    if (businessRes.ok) {
      const slug = storeSlug(await businessRes.json());
      if (slug) stores.add(slug);
    }
    return { ...categoryIndex(categoryRows), brands, stores };
  } catch {
    return null;
  }
}

/** Page size for the catalogue lists. The brands route allows at most 200 per page. */
export const CATALOGUE_PAGE_SIZE = 200;
const MAX_PAGES = 100;

/**
 * Every row of a paged Store API list (`limit`/`offset`, `count`), so a large catalogue is not
 * cut at the first page (review L1). Null when any page fails.
 */
export async function everyRow<T>(
  get: (path: string) => Promise<Response>,
  path: string,
  key: string,
): Promise<T[] | null> {
  const rows: T[] = [];
  const join = path.endsWith("?") ? "" : path.includes("?") ? "&" : "?";
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await get(`${path}${join}limit=${CATALOGUE_PAGE_SIZE}&offset=${rows.length}`);
    if (!res.ok) return null;
    const json = (await res.json()) as Record<string, unknown>;
    const batch = Array.isArray(json[key]) ? (json[key] as T[]) : [];
    rows.push(...batch);
    const count = typeof json.count === "number" ? json.count : rows.length;
    if (!batch.length || rows.length >= count) return rows;
  }
  return null;
}

/** Pages and guides from Payload, plus Medusa when a link needs it. A test may pass the whole index on `req.context.menuCatalogue`. */
export async function catalogueForLinks(
  req: PayloadRequest,
  links: readonly MenuLink[],
): Promise<MenuCatalogue> {
  const given = req.context?.menuCatalogue;
  if (isCatalogue(given)) return given;
  const base = await pagesAndGuides(req);
  if (!links.some(linkNeedsCatalogue)) return base;
  const live = await fetchCatalogue();
  if (!live) return base;
  return { ...base, ...live, catalogue: true };
}
