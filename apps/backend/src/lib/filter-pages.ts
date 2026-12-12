import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { BRAND_MODULE } from "../modules/brand";
import type BrandModuleService from "../modules/brand/service";
import { FILTER_PAGE_MODULE } from "../modules/filter-page";
import type FilterPageModuleService from "../modules/filter-page/service";
import { categoryIsPublic, categoryPublicPaths, type CategoryHandleRow } from "./redirects";

// Indexable filter landing pages (technical-seo-spec §5; issues 311, 859): the list staff keep in
// admin. A page is one category filtered by one brand at `/{category path}/{brand handle}`. Every
// filter combination that is not on the list is noindex (`filterIndexing`).

/** Most pages one installation keeps (the storefront loads them all). */
export const MAX_FILTER_PAGES = 500;

export type FilterPageIntro = { en: string; bn: string };

export type FilterPageView = {
  id: string;
  category_id: string;
  brand_id: string;
  /** As they are now; null when the category or the brand was deleted. */
  category: { handle: string; name: string } | null;
  brand: { handle: string; name: string } | null;
  /** Locale-free site path, or null when the category or the brand is gone. */
  path: string | null;
  /** The shop shows it: the category and its parents are public and the brand is active. */
  live: boolean;
  intro: FilterPageIntro;
};

/** A live page as the Store API returns it. */
export type StoreFilterPage = {
  category_id: string;
  category: string;
  brand: string;
  path: string;
  intro: FilterPageIntro;
};

type Row = { id: string; category_id: string; brand_id: string; intro: unknown };

/** The saved pages, oldest first, with the category's and brand's current handle and name. */
export async function listFilterPageViews(
  container: MedusaContainer,
  filter: { id?: string; category_id?: string; brand_id?: string } = {},
): Promise<FilterPageView[]> {
  const rows = (await container
    .resolve<FilterPageModuleService>(FILTER_PAGE_MODULE)
    .listFilterPages(filter, { order: { created_at: "ASC" }, take: null })) as Row[];
  if (!rows.length) return [];

  const categories = (await container.resolve(Modules.PRODUCT).listProductCategories(
    {},
    {
      select: ["id", "handle", "name", "parent_category_id", "is_active", "is_internal"],
      take: null,
    },
  )) as (CategoryHandleRow & { name: string })[];
  const categoryById = new Map(categories.map((c) => [c.id, c]));
  const paths = categoryPublicPaths(categories);
  const brands = await container
    .resolve<BrandModuleService>(BRAND_MODULE)
    .listBrands(
      { id: [...new Set(rows.map((r) => r.brand_id))] },
      { select: ["id", "handle", "name", "is_active"], take: null },
    );
  const brandById = new Map(brands.map((b) => [b.id, b]));

  return rows.map((row) => {
    const category = categoryById.get(row.category_id);
    const brand = brandById.get(row.brand_id);
    const categoryPath = paths.get(row.category_id);
    return {
      id: row.id,
      category_id: row.category_id,
      brand_id: row.brand_id,
      category: category ? { handle: category.handle, name: category.name } : null,
      brand: brand ? { handle: brand.handle, name: brand.name } : null,
      path: categoryPath && brand ? `${categoryPath}/${brand.handle}` : null,
      live: !!categoryPath && !!brand?.is_active && categoryIsPublic(row.category_id, categoryById),
      intro: row.intro as FilterPageIntro,
    };
  });
}

/** The pages the shop shows: what `GET /store/filter-pages` returns and the sitemap lists. */
export async function listStoreFilterPages(container: MedusaContainer): Promise<StoreFilterPage[]> {
  return (await listFilterPageViews(container))
    .filter((p) => p.live)
    .map((p) => ({
      category_id: p.category_id,
      category: p.category!.handle,
      brand: p.brand!.handle,
      path: p.path!,
      intro: p.intro,
    }));
}

/**
 * The indexing contract for a category's filter URL (issue 311). `filters` are the filters applied
 * on the category, by name. Only one brand and nothing else, with a page on the list, is
 * indexable; every other combination is `noindex`.
 */
export function filterIndexing(
  pages: readonly StoreFilterPage[],
  categoryId: string,
  filters: Readonly<Record<string, readonly string[]>>,
): { noindex: boolean; filter_page: StoreFilterPage | null } {
  const names = Object.keys(filters);
  const brands = filters.brand ?? [];
  const page =
    names.length === 1 && brands.length === 1
      ? pages.find((p) => p.category_id === categoryId && p.brand === brands[0])
      : undefined;
  return { noindex: !page, filter_page: page ?? null };
}
