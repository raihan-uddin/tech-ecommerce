import { Breadcrumb, cx, formatNumber, formatPrice } from "@technova/ui";
import { CompareTrayHost } from "../../../components/compare/CompareTrayHost.tsx";
import { IconGift } from "@technova/ui/icons";
import { heroRulesInUse } from "@technova/clients/home-banners";
import { CategorySupplement } from "../../../components/category/CategorySupplement.tsx";
import { TrackHeroSignals } from "../../../components/home/TrackHeroSignals.tsx";
import { getStorefrontSettings } from "../../../lib/data/settings.ts";
import { PageLinks } from "../../../components/category/PageLinks.tsx";
import { ListingBusy, ListingLoadMore } from "../../../components/category/LoadMore.tsx";
import { ReadMore } from "../../../components/category/ReadMore.tsx";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound, permanentRedirect } from "next/navigation";
import { cache } from "react";
import { ListingControls } from "../../../components/category/ListingControls.tsx";
import { listingFilters } from "../../../components/listing/listingFilters.tsx";
import {
  findProduct,
  ProductPage,
  productMetadata,
} from "../../../components/product/ProductPage.tsx";
import { ProductGrid } from "../../../components/ProductGrid.tsx";
import { localeUrl } from "../../../i18n/alternates.ts";
import { routing } from "../../../i18n/routing.ts";
import {
  categoryBottom,
  categoryFaqs,
  categoryPriceRows,
} from "../../../lib/catalog/category-bottom.ts";
import {
  buildCategoryTree,
  categoryIntro,
  categoryNote,
  descendantIds,
  href,
  pricesUpdatedBucket,
  type CategoryNode,
  type CategoryRecord,
} from "../../../lib/catalog/categories.ts";
import {
  filterPagePath,
  filterPageSlug,
  filterPageText,
  filterPageValue,
  findLandingPage,
  resolveFilterPages,
  type FilterPage,
  type ResolvedFilterPage,
} from "../../../lib/catalog/filter-pages.ts";
import { filterEntries, hasFilters, parseFilters } from "../../../lib/catalog/filters.ts";
import {
  DEFAULT_STATE,
  windowState,
  listingQuery,
  listingSeo,
  pagedSeo,
  parseListing,
  type ListingState,
} from "../../../lib/catalog/listing.ts";
import { NO_FILTERS } from "../../../lib/catalog/meili.ts";
import { listCategories } from "../../../lib/data/categories.ts";
import { getCategoryMeta, listBrands, readBrands } from "../../../lib/data/facets.ts";
import { getFilterPages } from "../../../lib/data/filter-pages.ts";
import { getCachedRedirectRules } from "../../../lib/data/redirects.ts";
import { isCleanQuery } from "../../../lib/query-route.ts";
import { priceListPath } from "../../../lib/routes.ts";
import { listCategory } from "../../../lib/search.ts";
import { seoOverrides, socialMetadata } from "../../../lib/seo-metadata.ts";
import { fitDescription, fitTitle } from "../../../lib/seo-fit.ts";
import { seoTemplates } from "../../../lib/seo-templates.ts";
import { site, siteUrl } from "../../../lib/site.ts";
import { breadcrumbListJsonLd, itemListJsonLd } from "../../../lib/structured-data.ts";
import { siteAlternates } from "../../../lib/bangla-site.ts";

// Category listing: /{category} and /{category}/{sub} (technical-seo-spec §2; T-02 198:1875,
// M03 27:15015). Products, counts and facets come from Meilisearch (lib/search.ts, §2.1), with
// the Store API (whole category, sorted in the app, brand and price filters only) as the fallback. Product pages
// (/{product}) resolve here too, after the category check (components/product/ProductPage.tsx).
// A curated filter landing page /{category path}/{brand} (§5, lib/catalog/filter-pages.ts) is the
// category listing with that brand applied: indexable, self-canonical, with its own intro.
// Listings read the query (sort, filters, page), so this route is rendered per request: a filter
// change is a client-side navigation within this one route, which keeps the sidebar, focus and
// scroll (issue 1232). A product's clean URL is served by the cached twin _p/[...rest] instead
// (lib/query-route.ts, issue 1274).

// `twin`: rendered by the cached product route (_p), which the proxy uses for known products only.
// Here, outside it, the one-segment path is mostly not a product (a 404 a visitor or bot made up),
// so its product lookup is not kept in the data cache (issue 1482).
type Props = PageProps<"/[locale]/[...rest]"> & { twin?: boolean };

interface Resolved {
  node: CategoryNode;
  parent?: CategoryNode;
}

function resolve(
  categories: readonly CategoryRecord[],
  segments: string[],
  locale: Locale,
): Resolved | null {
  if (segments.length > 2) return null;
  const tree = buildCategoryTree(categories, locale);
  const path = `/${segments.join("/")}`;
  for (const top of tree) {
    if (top.path === path) return { node: top };
    const child = top.children.find((c) => c.path === path);
    if (child) return { node: child, parent: top };
  }
  // Right handle under the wrong (or no) parent: send it to its one canonical URL.
  const last = segments.at(-1);
  for (const top of tree) {
    const hit = top.handle === last ? top : top.children.find((c) => c.handle === last);
    if (hit) permanentRedirect(href(hit.path, locale));
  }
  return null;
}

/** A curated landing page: a category's path plus one brand or one attribute value on the list. */
function resolveLanding(
  categories: readonly CategoryRecord[],
  segments: string[],
  locale: Locale,
  pages: readonly (FilterPage | ResolvedFilterPage)[],
): (Resolved & { page: FilterPage | ResolvedFilterPage }) | null {
  if (segments.length < 2 || segments.length > 3) return null;
  const all: Resolved[] = buildCategoryTree(categories, locale).flatMap((top) => [
    { node: top },
    ...top.children.map((node) => ({ node, parent: top })),
  ]);
  // A real category path always wins.
  if (all.some((r) => r.node.path === `/${segments.join("/")}`)) return null;
  const base = all.find((r) => r.node.path === `/${segments.slice(0, -1).join("/")}`);
  const slug = segments.at(-1)!;
  // Resolved pages are matched by category id, so a rename still finds the page (issue 1042).
  const page = base ? findLandingPage(base.node.id, slug, pages) : undefined;
  return base && page ? { ...base, page } : null;
}

// One load per request: generateMetadata and the page share the result, so the index (cached for
// the clean URL only) is queried once instead of twice (issue 750). cache() compares arguments by
// identity, hence the string key.
const loadListing = cache(async (locale: Locale, key: string) => {
  const [rest, query] = JSON.parse(key) as [string[], Awaited<Props["searchParams"]>];
  const state = parseListing(query);
  const [categories, rules, filterPages] = await Promise.all([
    listCategories(),
    getCachedRedirectRules(),
    getFilterPages(),
  ]);
  const landingPages = resolveFilterPages(
    filterPages,
    buildCategoryTree(categories, locale).flatMap((top) => [top, ...top.children]),
    rules,
  );
  const landingAt = resolveLanding(categories, rest, locale, landingPages);
  const resolved = landingAt ?? resolve(categories, rest, locale);
  if (!state || !resolved) notFound();
  const { node } = resolved;
  const matched = landingAt?.page;
  // A brand page's brand must be an active brand (its name is the heading).
  const brand = matched?.brand
    ? (await readBrands()).find((b) => b.handle === matched.brand)
    : undefined;
  if (matched?.brand && !brand) notFound();
  if (matched && !brand && !matched.attribute) notFound();
  const slug = matched ? filterPageSlug(matched) : null;
  const landing =
    matched && slug
      ? {
          brand,
          attribute: matched.attribute ?? null,
          label: brand ? brand.name : filterPageValue(matched, locale),
          path: filterPagePath(node.path, slug),
          intro: matched.intro[locale === "bn" ? "bn" : "en"],
          published: matched.published !== false,
          seoTitle: filterPageText(matched.seo_title, locale === "bn" ? "bn" : "en"),
          h1: filterPageText(matched.h1, locale === "bn" ? "bn" : "en"),
          description: filterPageText(matched.seo_description, locale === "bn" ? "bn" : "en"),
        }
      : undefined;
  // Spec facets + latest real price-update timestamp of this category (§1.3, issue 976).
  const { facets: definitions, pricesUpdatedAt } = await getCategoryMeta(node.handle);
  const parsed = parseFilters(
    query,
    definitions.map((d) => d.key),
  );
  // On a landing page the brand or the attribute value comes from the path, never from the query.
  const filters = landing?.brand
    ? { ...parsed, brands: [landing.brand.handle] }
    : landing?.attribute
      ? {
          ...parsed,
          attrs: { ...parsed.attrs, [landing.attribute.key]: [landing.attribute.value] },
        }
      : parsed;
  const extraAttrs = { ...filters.attrs };
  if (landing?.attribute) delete extraAttrs[landing.attribute.key];
  const record = categories.find((c) => c.id === node.id)!;
  const categoryIds = descendantIds(categories, node.id);
  const listing = await listCategory({
    handle: node.handle,
    categoryIds,
    state: windowState(state),
    filters,
    attrKeys: definitions.map((d) => d.key),
    numericAttrs: new Set(definitions.filter((d) => d.type === "number").map((d) => d.key)),
    ...(landing?.brand ? { brand: landing.brand.handle } : {}),
    ...(landing?.attribute
      ? { attribute: { key: landing.attribute.key, value: landing.attribute.value } }
      : {}),
    cached: isCleanQuery(query),
  });
  // Out-of-range page: 404 (page 1 of an empty category is fine).
  if (state.page > listing.totalPages) notFound();
  return {
    locale,
    state,
    filters,
    // Filters beyond the page's own: any of them makes the page noindex.
    extra: landing?.brand
      ? { ...filters, brands: [] }
      : landing?.attribute
        ? { ...filters, attrs: extraAttrs }
        : filters,
    // The client's own text for this category (landing pages have their own intro).
    intro: landing?.intro ?? categoryIntro(record, locale),
    // Per-category note chip (metadata `note` / `note_bn`, issue 976); omitted on landing pages.
    note: landing ? "" : categoryNote(record, locale),
    metadata: record.metadata,
    pricesUpdatedAt,
    // SEO text and FAQ are the category's own copy. A landing page keeps its intro only.
    bottom: landing ? null : categoryBottom(record.metadata, locale),
    faqs: landing ? [] : categoryFaqs(record.metadata, locale),
    categoryIds,
    definitions,
    ...resolved,
    landing,
    landingPages,
    listing,
    total: listing.total,
  };
});

async function load(params: Props["params"], searchParams: Props["searchParams"]) {
  const [{ locale, rest }, query] = await Promise.all([params, searchParams]);
  return loadListing(locale as Locale, JSON.stringify([rest, query]));
}

// One lookup per request for generateMetadata and the page (as loadListing): a fetch with a
// timeout signal is not deduplicated by fetch itself.
const productLookup = cache((locale: Locale, key: string, twin: boolean) =>
  findProduct(JSON.parse(key) as string[], locale, twin),
);

async function productFor(params: Props["params"], twin = false) {
  const { locale, rest } = await params;
  return productLookup(locale as Locale, JSON.stringify(rest), twin);
}

export async function generateMetadata({ params, searchParams, twin }: Props): Promise<Metadata> {
  const product = await productFor(params, twin);
  if (product) return productMetadata(product, (await params).locale as Locale);
  const { locale, node, state, extra, landing, total, metadata } = await load(params, searchParams);
  const t = await getTranslations({ locale, namespace: "category" });
  const seo = listingSeo(state);
  // Any facet filter is noindex,follow too (#159), except a curated landing page's own filter.
  // An unpublished page is noindex as well. A category or landing with no products is a thin
  // page: noindex until it has some, and the sitemap leaves it out (issue 798).
  const extraFilters = hasFilters(extra);
  if (extraFilters || (landing && !landing.published) || total === 0) seo.noindex = true;
  // Published, with no extra filters: canonical is this page (thin pages included). Otherwise
  // the canonical is the category, as for any filter that is not on the list.
  const selfCanonical = !landing || (landing.published && !extraFilters);
  const overrides = landing ? {} : seoOverrides(metadata, locale, { localizeText: true });
  // Own SEO text ?? the shop's template (issue 514) ?? the built-in text. An attribute page
  // reuses the brand template, with the value's label in {brand}.
  const template = await seoTemplates(landing ? "category_brand" : "category", locale);
  const vars = {
    category: node.name,
    brand: landing?.label ?? "",
    store: site.name,
    count: formatNumber(total),
  };
  const builtinTitle = !landing
    ? t("title", { category: node.name })
    : landing.attribute
      ? t("attributeTitle", { value: landing.label, category: node.name })
      : t("brandTitle", { brand: landing.label, category: node.name });
  const countVars = { store: site.name, count: total, n: formatNumber(total) };
  const builtinDescription = !landing
    ? t("metaDescription", { category: node.name, ...countVars })
    : landing.attribute
      ? t("attributeMetaDescription", { value: landing.label, category: node.name, ...countVars })
      : t("brandMetaDescription", { brand: landing.label, category: node.name, ...countVars });
  const ownTitle = (landing ? landing.seoTitle : overrides.title) ?? template("title", vars);
  // The built-in title gives up its less important parts until it fits (issue 1645).
  const tMeta = await getTranslations({ locale, namespace: "meta" });
  const name = landing ? `${landing.label} ${node.name}` : node.name;
  const page1Description =
    (landing ? landing.description : overrides.description) ??
    template("description", vars) ??
    builtinDescription;
  // Page 2+ get their own title and description (issue 547).
  const { titles, descriptions } = pagedSeo(
    {
      titles: ownTitle ? [ownTitle] : [builtinTitle, tMeta("titleShort", { name }), name],
      descriptions: [page1Description],
    },
    state.page,
    t("page"),
  );
  const { text: title, title: titleTag } = fitTitle(titles, site.name);
  const description = fitDescription(descriptions);
  const origin = siteUrl();
  const path = selfCanonical ? (landing?.path ?? node.path) : node.path;
  const canonicalQuery = selfCanonical ? seo.canonicalQuery : "";
  const canonicalUrl =
    localeUrl(path, locale, origin) + (canonicalQuery ? `?${canonicalQuery}` : "");
  return {
    // No "(Month Year)" until there is a real "prices updated" stamp (product owner).
    title: titleTag,
    description,
    // No hreflang set on a noindex page.
    alternates: await siteAlternates(
      path,
      locale,
      origin,
      seo.noindex ? [] : routing.locales,
      canonicalQuery,
    ),
    ...socialMetadata({
      locale,
      title,
      description,
      url: canonicalUrl,
      image: overrides.ogImage,
      siteName: site.name,
    }),
    ...(seo.noindex ? { robots: { index: false, follow: true } } : {}),
  };
}

function jsonLd(data: unknown) {
  return (
    <script
      type="application/ld+json"
      // JSON.stringify output with "<" escaped cannot close the script element.
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}

export default async function CategoryPage({ params, searchParams, twin }: Props) {
  const product = await productFor(params, twin);
  if (product) {
    const locale = (await params).locale as Locale;
    setRequestLocale(locale);
    return <ProductPage found={product} locale={locale} />;
  }
  const {
    locale,
    state,
    filters,
    extra,
    definitions,
    node,
    parent,
    landing,
    landingPages,
    listing,
    total,
    intro,
    note,
    pricesUpdatedAt,
    bottom,
    faqs,
    categoryIds,
  } = await load(params, searchParams);
  // The raw query for Load more: the server action rebuilds filters from it (issue 742).
  const loadMoreQuery = Object.fromEntries(
    Object.entries(await searchParams).filter(
      (entry): entry is [string, string | string[]] => entry[1] !== undefined,
    ),
  );
  setRequestLocale(locale);
  const [t, tFilters, tCommon, tProduct] = await Promise.all([
    getTranslations({ locale, namespace: "category" }),
    getTranslations({ locale, namespace: "filters" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "product" }),
  ]);
  const origin = siteUrl();
  // Paging and sorting stay on this page (a landing page keeps its clean URL).
  const basePath = href(landing?.path ?? node.path, locale);
  const headingTemplate = !landing
    ? t("title", { category: node.name })
    : landing.attribute
      ? t("attributeTitle", { value: landing.label, category: node.name })
      : t("brandTitle", { brand: landing.label, category: node.name });
  // The H1 override replaces the visible heading only. The document title is the SEO title.
  const title = landing?.h1 ?? headingTemplate;
  const crumbs: { label: string; href?: string; path: string }[] = [
    { label: tCommon("home"), href: href("/", locale), path: "/" },
    ...(parent ? [{ label: parent.name, href: href(parent.path, locale), path: parent.path }] : []),
    landing
      ? { label: node.name, href: href(node.path, locale), path: node.path }
      : { label: node.name, path: node.path },
    ...(landing ? [{ label: landing.label, path: landing.path }] : []),
  ];
  // Chips: sub-categories of this category, or the siblings of a sub-category.
  const chipsOf = parent ?? node;
  const chips = chipsOf.children.length ? [chipsOf, ...chipsOf.children] : [];
  const sortLabels: Record<ListingState["sort"], string> = {
    recommended: t("sortRecommended"),
    price_asc: t("sortPriceAsc"),
    price_desc: t("sortPriceDesc"),
    newest: t("sortNewest"),
  };
  const to = listing.from + listing.items.length - 1;
  // The part of the title a phone shows: the category (with the brand on a landing page).
  const shortName = landing?.h1
    ? landing.h1
    : landing
      ? `${landing.label} ${node.name}`
      : node.name;
  const nameAt = title.indexOf(shortName);
  // "Popular:" (198:1912): this category's curated brand pages, each an indexable URL of its
  // own, with the product count when the index gave one. A brand without products is left out.
  const allBrands = await listBrands();
  const popular = landing
    ? []
    : landingPages
        .filter((p) => p.categoryId === node.id && !!p.brand && p.published !== false)
        .flatMap((p) => {
          const handle = p.brand!;
          const brand = allBrands.find((b) => b.handle === handle);
          const count = listing.facets.brand_handle?.[handle];
          if (!brand || count === 0) return [];
          return [
            {
              handle,
              href: href(filterPagePath(node.path, handle), locale),
              label:
                count === undefined
                  ? brand.name
                  : tFilters("count", { label: brand.name, n: formatNumber(count) }),
            },
          ];
        });
  // The grid / list toggle keeps everything else, the page included.
  const viewHref = (view: ListingState["view"]) => {
    const q = new URLSearchParams([
      ...new URLSearchParams(listingQuery({ ...state, view })),
      ...filterEntries(extra),
      ...(state.page > 1 ? [["page", String(state.page)]] : []),
    ]).toString();
    return q ? `${basePath}?${q}` : basePath;
  };
  // Kept on filter changes: sort, size and availability (page resets).
  const keep: [string, string][] = [...new URLSearchParams(listingQuery(state))];
  const sortOptions = (Object.keys(sortLabels) as ListingState["sort"][]).map((s) => ({
    value: s,
    label: sortLabels[s],
  }));
  // Price table (198:2085): the category's own products, cheapest first, independent of the
  // shopper's filters and page. One price-sorted page (the largest listing page). Listings put
  // out of stock after in-stock, so a cheaper out-of-stock product past this page is left out.
  const priced = await listCategory({
    handle: node.handle,
    categoryIds,
    state: { ...DEFAULT_STATE, sort: "price_asc", limit: 60 },
    filters: landing?.brand
      ? { brands: [landing.brand.handle], attrs: {} }
      : landing?.attribute
        ? { brands: [], attrs: { [landing.attribute.key]: [landing.attribute.value] } }
        : NO_FILTERS,
    attrKeys: landing?.attribute ? [landing.attribute.key] : [],
    numericAttrs: new Set(
      landing?.attribute && /^-?\d+(\.\d+)?$/.test(landing.attribute.value)
        ? [landing.attribute.key]
        : [],
    ),
    priceList: true,
    ...(landing?.brand ? { brand: landing.brand.handle } : {}),
    ...(landing?.attribute
      ? { attribute: { key: landing.attribute.key, value: landing.attribute.value } }
      : {}),
    // The same table for every query string: one cached entry per page.
    cached: true,
  });
  const priceRows = categoryPriceRows(priced.items);
  const priceName = landing ? `${landing.label} ${node.name}` : node.name;
  // The full price list (issue 167). It exists whenever this category has a priced product; a
  // landing page links to it with its own filter applied.
  const priceQuery = landing?.brand
    ? `?brand=${landing.brand.handle}`
    : landing?.attribute
      ? `?attr_${landing.attribute.key}=${encodeURIComponent(landing.attribute.value)}`
      : "";
  const priceListHref = href(priceListPath(node.handle), locale) + priceQuery;
  const updatedBucket = pricesUpdatedBucket(pricesUpdatedAt);
  const pricesUpdatedLabel = updatedBucket
    ? updatedBucket.kind === "today"
      ? t("pricesUpdatedToday")
      : updatedBucket.kind === "yesterday"
        ? t("pricesUpdatedYesterday")
        : t("pricesUpdatedDaysAgo", { n: formatNumber(updatedBucket.days) })
    : null;
  const {
    sidebar,
    sheet,
    chips: filterChips,
  } = await listingFilters({
    locale,
    // A landing page's brand is a ticked facet: filter changes go to the category's query URLs.
    basePath: href(node.path, locale),
    keep,
    // Without the index a spec filter in the URL was not applied, so it gets no chip. The
    // landing page's own attribute is applied in the app, so its chip stays.
    filters: listing.indexed
      ? filters
      : {
          ...filters,
          attrs: landing?.attribute ? { [landing.attribute.key]: [landing.attribute.value] } : {},
        },
    indexed: true,
    facets: listing.facets,
    priceBounds: listing.priceBounds,
    definitions,
    brands: allBrands,
    inStock: state.inStock,
    total: listing.total,
  });

  // Sub-category chips: 28 px on phones in one scrolling row (TM-02 198:10817; the row's own
  // padding keeps their 44 px tap areas from being clipped), 36 px from md up. They are in the
  // header on phones and desktop, and in the toolbar row on tablets.
  const chipsNav = (className: string) =>
    chips.length ? (
      <nav aria-label={t("subcategories")} className={className}>
        <ul className="flex gap-2 max-lg:overflow-x-auto max-md:-mx-gutter max-md:-my-2 max-md:px-gutter max-md:py-2 md:max-lg:gap-2.5 lg:flex-wrap">
          {chips.map((c) => {
            const current = c.id === node.id && !landing;
            return (
              <li key={c.id} className="shrink-0">
                <a
                  href={href(c.path, locale)}
                  aria-current={current ? "page" : undefined}
                  className={cx(
                    "tap-target inline-flex h-7 large-text:h-auto items-center rounded-full border px-3 text-caption font-medium whitespace-nowrap md:h-9 md:px-3.5 md:text-body",
                    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                    current
                      ? "border-brand-primary bg-brand-primary-soft text-brand-primary-text"
                      : "border-line-default bg-surface-card text-fg-secondary hover:border-brand-primary",
                  )}
                >
                  {c.name}
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
    ) : null;

  // The home hero's rules (issue 139) may ask who viewed this category: recorded in the visitor's
  // browser, after consent, only while a slide has such a rule.
  const heroRulesOn = heroRulesInUse(
    (await getStorefrontSettings().catch(() => null))?.home_banners,
  );

  const itemList = itemListJsonLd(listing.items, listing.from, listing.total, locale, origin);
  return (
    <main
      id="main"
      data-page-type="category"
      className="mx-auto flex max-w-page flex-col gap-4 px-gutter py-5 md:gap-6"
    >
      {heroRulesOn ? (
        <TrackHeroSignals categories={[...(parent ? [parent.handle] : []), node.handle]} />
      ) : null}
      {jsonLd(
        breadcrumbListJsonLd(
          crumbs.map((c) => ({ name: c.label, path: c.path })),
          locale,
          origin,
        ),
      )}
      {itemList ? jsonLd(itemList) : null}

      <Breadcrumb
        // Phones: one line of the parent pages (issue 1640), so the BreadcrumbList above is
        // never markup for something the visitor cannot see. The name is the heading below.
        compact="md"
        label={t("breadcrumb")}
        items={crumbs.map(({ label, href }) => ({ label, href }))}
      />

      {/* Phones (M03 27:15015): no card, smaller title and one row of chips, so the first products
          are on the first screen (issue 762). */}
      <header className="flex flex-col gap-4 md:gap-3.5 lg:rounded-card lg:border lg:border-line-default lg:bg-surface-card lg:p-6">
        {/* 198:1881: title + count 4 px below, with optional note chip on the right (issue 976). */}
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between lg:gap-4">
          <div className="flex flex-col gap-1">
            {/* Phones (TM-02 198:10816): the name alone, with the count beside it. The h1's text
                is the same title at every width; only the words around the name are hidden. */}
            <div className="flex items-baseline gap-1.5 large-text:flex-wrap">
              <h1 className="text-h2 text-fg-primary lg:text-h1">
                {nameAt < 0 ? (
                  title
                ) : (
                  <>
                    <span className="max-md:hidden">{title.slice(0, nameAt)}</span>
                    {shortName}
                    <span className="max-md:hidden">{title.slice(nameAt + shortName.length)}</span>
                  </>
                )}
              </h1>
              <span data-testid="listing-count" className="text-h2 text-fg-primary md:hidden">
                ({formatNumber(total)})
              </span>
            </div>
            <p className="text-body text-fg-secondary max-md:hidden">
              {t("count", { count: total, n: formatNumber(total) })}
            </p>
          </div>
          {note ? (
            <p
              data-testid="category-note"
              className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-md bg-brand-accent-soft px-3.5 py-2 text-body-sm font-medium text-brand-accent-text max-md:hidden lg:max-w-md"
            >
              <IconGift size={16} className="shrink-0" aria-hidden />
              <span>{note}</span>
            </p>
          ) : null}
        </div>
        {intro ? (
          // Phones have no intro in the frame (TM-02): the products come first there.
          <div className="max-md:hidden">
            <ReadMore
              text={intro}
              more={t("readMore")}
              less={t("readLess")}
              testId="listing-intro"
            />
          </div>
        ) : null}
        {pricesUpdatedLabel || priceRows.length ? (
          // T-02 198:1879: "Prices updated …" pill (issue 976) + link to the full price list.
          <div className="flex flex-wrap items-center gap-3 max-md:hidden">
            {pricesUpdatedLabel ? (
              <span
                data-testid="prices-updated-pill"
                className="inline-flex h-7 large-text:h-auto items-center gap-1.5 rounded-full bg-status-success-soft px-3 text-caption font-semibold text-status-success-text"
              >
                <span
                  aria-hidden="true"
                  className="size-2 shrink-0 rounded-full bg-status-success"
                />
                <span>{pricesUpdatedLabel}</span>
              </span>
            ) : null}
            {priceRows.length ? (
              <a
                href={priceListHref}
                data-testid="price-list-link"
                className="tap-target inline-flex items-center gap-1 rounded-xs text-caption font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
              >
                <span>{t("seePriceList")}</span>
                <span aria-hidden="true">→</span>
              </a>
            ) : null}
          </div>
        ) : null}
        {chipsNav("md:max-lg:hidden")}
        {popular.length ? (
          <nav aria-label={t("popular")} className="flex items-center gap-2 max-md:hidden">
            <span
              aria-hidden="true"
              className="shrink-0 text-body-sm font-semibold text-fg-secondary"
            >
              {t("popular")}:
            </span>
            <ul className="flex min-w-0 flex-wrap items-center gap-2">
              {popular.map((p) => (
                <li key={p.handle}>
                  <a
                    href={p.href}
                    className={cx(
                      "inline-flex min-h-11 items-center rounded-full border border-line-default bg-surface-card px-3 text-caption font-semibold text-fg-primary hover:border-brand-primary md:min-h-7",
                      "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                    )}
                  >
                    {p.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
      </header>

      <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[--spacing(70)_minmax(0,1fr)] lg:items-start lg:gap-6">
        {sidebar}
        <section aria-labelledby="listing-heading" className="flex min-w-0 flex-col gap-4">
          <div className="flex items-center gap-2 large-text:flex-wrap md:gap-2.5 lg:gap-3 lg:rounded-card lg:border lg:border-line-default lg:bg-surface-card lg:px-4 lg:py-3">
            <h2
              id="listing-heading"
              className="text-body font-medium text-fg-secondary max-lg:sr-only lg:min-w-0 lg:flex-1"
              aria-live="polite"
            >
              {listing.total
                ? t("showing", {
                    from: formatNumber(listing.from),
                    to: formatNumber(to),
                    total: formatNumber(listing.total),
                  })
                : t("count", { count: 0, n: "0" })}
            </h2>
            {sheet}
            {/* Tablets (TT-02 255:32939): the chips sit between the Filters button and the sort. */}
            {chipsNav("min-w-0 flex-1 max-md:hidden lg:hidden")}
            <ListingControls
              action={basePath}
              hidden={filterEntries(extra)}
              sort={state.sort}
              limit={String(state.limit)}
              inStock={state.inStock}
              sortOptions={sortOptions}
              limitOptions={["20", "40", "60"].map((v) => ({ value: v, label: v }))}
              labels={{
                availability: t("availability"),
                inStockOnly: t("inStockOnly"),
                sort: t("sort"),
                show: t("show"),
                apply: t("apply"),
              }}
              view={{
                current: state.view,
                gridHref: viewHref("grid"),
                listHref: viewHref("list"),
                label: t("view"),
                grid: t("viewGrid"),
                list: t("viewList"),
              }}
            />
          </div>
          {filterChips}
          {listing.indexDown && Object.keys(extra.attrs).length ? (
            // The fallback cannot filter by spec (issue 1996).
            <p className="text-body text-fg-secondary">{tFilters("away")}</p>
          ) : null}

          {listing.items.length ? (
            <ListingBusy>
              <ListingLoadMore
                // A new filter, sort or size remounts it: no stale appended pages.
                key={`${state.page}-${state.upto}-${state.limit}-${state.view}-${JSON.stringify(loadMoreQuery)}`}
                total={listing.total}
                label={t("loadMore")}
                busyLabel={t("loadMoreBusy")}
                retryLabel={t("loadMoreRetry")}
                errorLabel={t("loadMoreError")}
                loadedLabel={t("loadMoreLoaded")}
                showingLabel={t("loadMoreShowing")}
                request={{
                  locale,
                  handle: node.handle,
                  query: loadMoreQuery,
                  state,
                  ...(landing?.brand ? { brand: landing.brand.handle } : {}),
                  ...(landing?.attribute
                    ? { attribute: { key: landing.attribute.key, value: landing.attribute.value } }
                    : {}),
                }}
              >
                <ProductGrid
                  products={listing.items}
                  locale={locale}
                  t={tProduct}
                  priorityCount={2}
                  columns={3}
                  view={state.view}
                  quickView
                  gaList={{ id: "category", name: node.name }}
                />
              </ListingLoadMore>
            </ListingBusy>
          ) : (
            <p className="text-fg-secondary">
              {state.inStock || hasFilters(extra) ? t("emptyFiltered") : t("empty")}
            </p>
          )}

          {/* Load more is the visible control; these links stay for crawlers (?page=N renders on the
              server) and show only to a keyboard user who tabs into them. */}
          <PageLinks
            page={state.page}
            totalPages={Math.max(1, Math.ceil(listing.total / state.limit))}
            basePath={basePath}
            query={new URLSearchParams([...keep, ...filterEntries(extra)]).toString()}
            label={t("pagination")}
            previousLabel={t("previous")}
            nextLabel={t("next")}
            pageLabel={t("page")}
          />
          <CategorySupplement
            bottom={
              bottom
                ? {
                    heading: bottom.heading,
                    body: bottom.body,
                    more: t("readMore"),
                    less: t("readLess"),
                  }
                : null
            }
            prices={
              priceRows.length
                ? {
                    heading: t("priceHeading", { category: priceName }),
                    rows: priceRows.map((row) => ({
                      path: row.path,
                      href: href(row.path, locale),
                      title: row.title,
                      priceLabel: formatPrice(row.price),
                      ...(row.perMetre ? { priceUnit: tProduct("perMetre") } : {}),
                    })),
                    viewAll: { href: priceListHref, label: t("fullPriceList") },
                  }
                : null
            }
            faqs={
              faqs.length
                ? { heading: t("faqHeading", { category: node.name }), items: faqs }
                : null
            }
          />
        </section>
      </div>
      <CompareTrayHost locale={locale} />
    </main>
  );
}
