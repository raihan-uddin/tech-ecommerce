import { connection } from "next/server";
import { routing } from "../../../i18n/routing.ts";
import { buildCategoryTree, categoriesWithProducts } from "../../../lib/catalog/categories.ts";
import { filterPages } from "../../../lib/catalog/filter-pages.ts";
import { contentPaths, getContentDoc, type ContentSlug } from "../../../lib/content.ts";
import { listCategories } from "../../../lib/data/categories.ts";
import { listBrands } from "../../../lib/data/facets.ts";
import { listProductsForSitemap } from "../../../lib/data/products.ts";
import { getCachedRedirectRules } from "../../../lib/data/redirects.ts";
import { readBusinessSettings } from "../../../lib/data/settings.ts";
import { MedusaUnavailableError } from "../../../lib/data/store.ts";
import { siteUrl } from "../../../lib/site.ts";
import { showroomFromSettings } from "../../../lib/showrooms.ts";
import {
  brandUrls,
  categoryUrls,
  filterPageUrls,
  pageUrls,
  productUrls,
  SITEMAPS,
  storeUrls,
  urlsetXml,
  type SitemapName,
  type SitemapUrl,
} from "../../../lib/sitemap.ts";

// Child sitemaps /sitemaps/{pages,categories,brands,products}.xml (technical-seo-spec §6). Built from the
// cached Store API data (tag `listing`), so a product or category change refreshes them too.

export const dynamicParams = false;
// Static, refreshed by the `listing` tag; this is the safety net (store.ts SAFETY_REVALIDATE_SECONDS).
export const revalidate = 600;

export function generateStaticParams() {
  return SITEMAPS.map((name) => ({ file: `${name}.xml` }));
}

async function urls(name: SitemapName): Promise<SitemapUrl[]> {
  const origin = siteUrl();
  const locales = routing.locales;
  if (name === "pages") {
    const content = (Object.keys(contentPaths) as ContentSlug[]).map((slug) => ({
      path: contentPaths[slug],
      docs: Object.fromEntries(locales.map((l) => [l, getContentDoc(slug, l)])),
    }));
    // Showrooms join the pages sitemap only when an address is published. A down backend throws,
    // so GET answers 503 instead of caching a sitemap without the showroom.
    const settings = await readBusinessSettings();
    const slugs = Object.fromEntries(
      locales.map((locale) => [locale, showroomFromSettings(settings, locale)?.slug]),
    );
    return [...pageUrls(origin, locales, content), ...storeUrls(slugs, origin, locales)];
  }
  const [categories, products] = await Promise.all([listCategories(), listProductsForSitemap()]);
  if (name === "categories") {
    const updated = new Map(categories.map((c) => [c.id, c.updated_at ?? undefined]));
    const lastmod = (id: string) => {
      const v = updated.get(id);
      return v ? new Date(v).toISOString() : undefined;
    };
    const withProducts = categoriesWithProducts(
      categories,
      products.flatMap((p) => (p.categories ?? []).map((c) => c.id)),
    );
    const tree = buildCategoryTree(categories, "en");
    // Curated filter landing pages: listed while the brand has a product in the category.
    const byBrand = new Map<string, Set<string>>();
    const hasProducts = (categoryId: string, brand: string) => {
      if (!byBrand.has(brand)) {
        byBrand.set(
          brand,
          categoriesWithProducts(
            categories,
            products
              .filter((p) => p.brand?.handle === brand)
              .flatMap((p) => (p.categories ?? []).map((c) => c.id)),
          ),
        );
      }
      return byBrand.get(brand)!.has(categoryId);
    };
    // Cached rules (tag `redirects`), so a renamed landing is listed at its new path.
    // The no-store list would make this route dynamic.
    const redirects = await getCachedRedirectRules();
    return [
      ...categoryUrls(tree, origin, locales, withProducts, lastmod),
      ...filterPageUrls(filterPages, tree, origin, locales, hasProducts, redirects),
    ];
  }
  if (name === "brands") {
    // Active brands with at least one product (an empty brand page is a 404).
    const used = new Set(products.map((p) => p.brand?.handle));
    const brands = (await listBrands()).filter((b) => used.has(b.handle));
    return brandUrls(
      brands.map((b) => b.handle),
      origin,
      locales,
    );
  }
  return productUrls(products, origin, locales, new Set(categories.map((c) => c.handle)));
}

export async function GET(_request: Request, { params }: RouteContext<"/sitemaps/[file]">) {
  const name = (await params).file.replace(/\.xml$/, "") as SitemapName;
  try {
    return new Response(urlsetXml(await urls(name)), {
      headers: { "content-type": "application/xml; charset=utf-8" },
    });
  } catch (err) {
    if (!(err instanceof MedusaUnavailableError)) throw err;
    // Backend down: answer per request (never cache an empty sitemap); crawlers retry later.
    await connection();
    console.error(err);
    return new Response("Sitemap temporarily unavailable", {
      status: 503,
      headers: { "retry-after": "600" },
    });
  }
}
