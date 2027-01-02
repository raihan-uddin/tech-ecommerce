import { Breadcrumb, cx, formatNumber, formatPrice, Pagination, StockBadge } from "@technova/ui";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { cache } from "react";
import { FaqItems } from "../../../../components/category/CategorySupplement.tsx";
import { localeUrl } from "../../../../i18n/alternates.ts";
import { routing } from "../../../../i18n/routing.ts";
import { categoryFaqs } from "../../../../lib/catalog/category-bottom.ts";
import { descendantIds, href, pricesUpdatedBucket } from "../../../../lib/catalog/categories.ts";
import { facetGroups } from "../../../../lib/catalog/facet-groups.ts";
import { filterEntries, hasFilters, parseFilters } from "../../../../lib/catalog/filters.ts";
import { DEFAULT_STATE, pagedSeo, parseListing } from "../../../../lib/catalog/listing.ts";
import {
  findPriceListCategory,
  hasPricedProduct,
  monthYearLabel,
  PRICE_LIST_ROWS,
  priceListAnswer,
  priceListChips,
  priceListPicks,
  priceStats,
  shortSpecs,
} from "../../../../lib/catalog/price-list.ts";
import { listCategories } from "../../../../lib/data/categories.ts";
import { getCategoryMeta, listBrands } from "../../../../lib/data/facets.ts";
import { isCleanQuery } from "../../../../lib/query-route.ts";
import { priceListPath } from "../../../../lib/routes.ts";
import { listCategory, listCategoryCards } from "../../../../lib/search.ts";
import { socialMetadata } from "../../../../lib/seo-metadata.ts";
import { site, siteUrl } from "../../../../lib/site.ts";
import { fitDescription, fitTitle } from "../../../../lib/seo-fit.ts";
import { seoTemplates } from "../../../../lib/seo-templates.ts";
import { breadcrumbListJsonLd, itemListJsonLd } from "../../../../lib/structured-data.ts";
import { siteAlternates } from "../../../../lib/bangla-site.ts";

// Price list /price-list/{category} (technical-seo-spec §2-§4; T-09 198:9056, T48 171:5319,
// M28 137:1793). Issue 1075 matches those frames. Not shown, because nothing in the catalogue
// backs them: the "Checked by …" line, a time of day on the stamp, price-band chips ("Under ৳…")
// and "Best for …" lines on the picks (lib/catalog/price-list.ts). The picks stay the cheapest
// in stock and the cheapest of the largest brands, and they are desktop and tablet only (M28 has
// no picks block). The page reads the query string, so it is rendered per request: the month in
// the heading is always the current month in Bangladesh time.

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

type Props = PageProps<"/[locale]/price-list/[category]">;

// One load per request, shared by generateMetadata and the page (as on the category page).
const loadPriceList = cache(async (locale: Locale, key: string) => {
  const [handle, query] = JSON.parse(key) as [string, Awaited<Props["searchParams"]>];
  const parsed = parseListing(query);
  const categories = await listCategories();
  const found = findPriceListCategory(categories, handle, locale);
  if (!parsed || !found) notFound();
  const { node } = found;
  const categoryIds = descendantIds(categories, node.id);
  const [all, { facets: definitions, pricesUpdatedAt }, brands] = await Promise.all([
    listCategoryCards(categoryIds),
    getCategoryMeta(node.handle),
    listBrands(),
  ]);
  // No priced product: no price list.
  if (!hasPricedProduct(all.map((p) => p.card))) notFound();
  // Only the page number is read from the listing state: the table is always cheapest first.
  const state = { ...DEFAULT_STATE, page: parsed.page, sort: "price_asc" as const };
  const { brands: brandFilter, attrs } = parseFilters(
    query,
    definitions.map((d) => d.key),
  );
  const asked = { brands: brandFilter, attrs };
  const listing = await listCategory({
    handle: node.handle,
    categoryIds,
    state: { ...state, limit: PRICE_LIST_ROWS },
    filters: asked,
    attrKeys: definitions.map((d) => d.key),
    numericAttrs: new Set(definitions.filter((d) => d.type === "number").map((d) => d.key)),
    cached: isCleanQuery(query),
    priceList: true,
  });
  if (state.page > listing.totalPages) notFound();
  // Without the index a spec filter in the URL was not applied: it is not a filter here.
  const filters = listing.indexed ? asked : { ...asked, attrs: {} };
  return {
    locale,
    page: state.page,
    filters,
    filtersAway: !!listing.indexDown && Object.keys(attrs).length > 0,
    definitions,
    brands,
    pricesUpdatedAt,
    all,
    listing,
    metadata: categories.find((c) => c.id === node.id)!.metadata,
    path: priceListPath(node.handle),
    ...found,
  };
});

async function load(params: Props["params"], searchParams: Props["searchParams"]) {
  const [{ locale, category }, query] = await Promise.all([params, searchParams]);
  return loadPriceList(locale as Locale, JSON.stringify([category, query]));
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale, node, page, filters, all, path } = await load(params, searchParams);
  const [t, tCategory] = await Promise.all([
    getTranslations({ locale, namespace: "priceList" }),
    getTranslations({ locale, namespace: "category" }),
  ]);
  const month = monthYearLabel(new Date(), locale);
  // The shop's template (issue 514) ?? the built-in text. Price lists have no own SEO fields.
  const template = await seoTemplates("price_list", locale);
  const vars = {
    category: node.name,
    month,
    store: site.name,
    count: formatNumber(all.length),
  };
  const ownTitle = template("title", vars);
  const page1Description =
    template("description", vars) ??
    t("metaDescription", {
      category: node.name,
      month,
      store: site.name,
      count: tCategory("count", { count: all.length, n: formatNumber(all.length) }),
    });
  // Page 2+ get their own title and description (issue 547).
  const names = { category: node.name, month };
  const { titles, descriptions } = pagedSeo(
    {
      // The built-in title gives up its less important parts until it fits (issue 1645).
      titles: ownTitle ? [ownTitle] : [t("title", names), t("titleShort", names)],
      descriptions: [page1Description],
    },
    page,
    tCategory("page"),
  );
  const { text: title, title: titleTag } = fitTitle(titles, site.name);
  const description = fitDescription(descriptions);
  // Self-canonical, `?page=n` included (§3); a filter chip makes the page noindex,follow (§5).
  const noindex = hasFilters(filters);
  const canonicalQuery = page > 1 ? `page=${page}` : "";
  const origin = siteUrl();
  return {
    title: titleTag,
    description,
    alternates: await siteAlternates(
      path,
      locale,
      origin,
      noindex ? [] : routing.locales,
      canonicalQuery,
    ),
    ...socialMetadata({
      locale,
      title,
      description,
      url: localeUrl(path, locale, origin) + (canonicalQuery ? `?${canonicalQuery}` : ""),
      siteName: site.name,
    }),
    ...(noindex ? { robots: { index: false, follow: true } } : {}),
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

export default async function PriceListPage({ params, searchParams }: Props) {
  const {
    locale,
    node,
    parent,
    page,
    filters,
    filtersAway,
    definitions,
    brands,
    pricesUpdatedAt,
    all,
    listing,
    metadata,
    path,
  } = await load(params, searchParams);
  setRequestLocale(locale);
  const [t, tCategory, tCommon, tProduct, tFilters] = await Promise.all([
    getTranslations({ locale, namespace: "priceList" }),
    getTranslations({ locale, namespace: "category" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "product" }),
    getTranslations({ locale, namespace: "filters" }),
  ]);
  const origin = siteUrl();
  const basePath = href(path, locale);
  const month = monthYearLabel(new Date(), locale);
  const crumbName = t("crumb", { category: node.name });
  const crumbs = [
    { name: tCommon("home"), path: "/" },
    ...(parent ? [{ name: parent.name, path: parent.path }] : []),
    { name: node.name, path: node.path },
    { name: crumbName, path },
  ];

  // The same real "prices updated" day as the category page (Dhaka calendar days, issue 976).
  const bucket = pricesUpdatedBucket(pricesUpdatedAt);
  const updatedLabel = bucket
    ? bucket.kind === "today"
      ? tCategory("pricesUpdatedToday")
      : bucket.kind === "yesterday"
        ? tCategory("pricesUpdatedYesterday")
        : tCategory("pricesUpdatedDaysAgo", { n: formatNumber(bucket.days) })
    : null;

  const money = (amount: number, perMetre: boolean) =>
    perMetre ? `${formatPrice(amount)} ${tProduct("perMetre")}` : formatPrice(amount);
  // Quick answer: the shop's own text when written, else worked out from the prices.
  const stats = priceStats(all.map((p) => p.card));
  const answer =
    priceListAnswer(metadata, locale) ||
    (stats
      ? stats.count === 1
        ? t("answerOne", {
            category: node.name,
            store: site.name,
            price: money(stats.min, stats.perMetre),
          })
        : stats.min === stats.max
          ? t("answerSame", {
              category: node.name,
              store: site.name,
              n: formatNumber(stats.count),
              price: money(stats.min, stats.perMetre),
            })
          : t("answerRange", {
              category: node.name,
              store: site.name,
              min: formatPrice(stats.min),
              max: money(stats.max, stats.perMetre),
              typical: money(stats.typical, stats.perMetre),
              n: formatNumber(stats.count),
            })
      : "");

  const chips = priceListChips(
    facetGroups({
      facets: listing.facets,
      definitions,
      brands,
      filters,
      locale,
      labels: { brand: tFilters("brand"), yes: tFilters("yes"), no: tFilters("no") },
    }),
    definitions,
  );
  const filtered = hasFilters(filters);
  const chipClass = (active: boolean) =>
    cx(
      "tap-target inline-flex h-7 large-text:h-auto items-center rounded-full border px-3 text-caption font-semibold whitespace-nowrap",
      focusRing,
      active
        ? "border-brand-primary bg-brand-primary text-brand-on-primary"
        : "border-line-default bg-surface-card text-fg-primary hover:border-brand-primary",
    );

  const brandName = new Map(brands.map((b) => [b.handle, b.name]));
  const picks = priceListPicks(all.map((p) => ({ ...p.card, brand: p.brand })));
  const faqs = categoryFaqs(metadata, locale);
  const stockLabel = {
    in_stock: tProduct("inStock"),
    low_stock: t("lowStock"),
    out_of_stock: tProduct("outOfStock"),
  };
  // T-09 is one row of columns. T48 wraps the same cells: number + model, then specs + price +
  // status, then View. M28 is the model and a price, with specs and status under the model.
  const headRow =
    "md:max-lg:grid md:max-lg:grid-cols-12 md:max-lg:items-center md:max-lg:gap-y-3 md:max-lg:px-5 md:max-lg:py-3";
  // Phones (M28) separate rows with a hairline. Tablet and desktop (T48, T-09) use a zebra fill.
  const bodyRow =
    "max-md:border-b max-md:border-line-default max-md:last:border-b-0 md:even:bg-surface-page max-md:flex max-md:items-center max-md:gap-2.5 max-md:px-3.5 large-text:flex-wrap large-text:gap-y-0! md:max-lg:grid md:max-lg:grid-cols-12 md:max-lg:items-center md:max-lg:gap-y-3 md:max-lg:px-5 md:max-lg:py-3.5";
  const desk = "lg:px-5 lg:py-3.5";
  const th = "lg:px-5 lg:py-3 text-start text-caption font-semibold text-fg-secondary";

  const itemList = itemListJsonLd(listing.items, listing.from, listing.total, locale, origin);
  return (
    <main
      id="main"
      className="mx-auto flex max-w-page flex-col gap-3.5 px-gutter py-4 md:gap-8 md:py-6"
    >
      {jsonLd(breadcrumbListJsonLd(crumbs, locale, origin))}
      {itemList ? jsonLd(itemList) : null}

      <Breadcrumb
        // Phones: one line of the parent pages, as the category page (issue 1640).
        compact="md"
        label={tCategory("breadcrumb")}
        items={crumbs.map((c, i) =>
          i === crumbs.length - 1
            ? { label: c.name }
            : { label: c.name, href: href(c.path, locale) },
        )}
      />

      <header className="flex flex-col gap-3.5 md:gap-3">
        <h1 className="text-h4 font-extrabold text-fg-primary md:text-lead md:font-extrabold">
          {t("title", { category: node.name, month })}
        </h1>
        <div className="flex flex-wrap items-center gap-3">
          {updatedLabel ? (
            <span
              data-testid="prices-updated-pill"
              className="inline-flex items-center gap-1.5 rounded-full bg-status-success-soft px-2.5 py-1 text-caption font-semibold text-status-success-text md:px-3 md:py-1.5"
            >
              <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-status-success" />
              <span>{updatedLabel}</span>
            </span>
          ) : null}
          {/* M28 has no count beside the stamp. The number is real, so it stays from the tablet up. */}
          <p className="text-body-sm text-fg-secondary max-md:hidden">
            {tCategory("count", { count: all.length, n: formatNumber(all.length) })}
          </p>
        </div>
      </header>

      {answer ? (
        <section
          aria-labelledby="price-list-answer"
          data-testid="price-list-answer"
          className="flex flex-col gap-1.5 rounded-2xl bg-brand-primary-soft p-3.5 md:gap-2 md:p-6"
        >
          <h2 id="price-list-answer" className="text-body-sm font-bold text-brand-primary-text">
            {t("quickAnswer")}
          </h2>
          <p className="text-body text-fg-primary md:text-body-lg">{answer}</p>
        </section>
      ) : null}

      {chips.length ? (
        <nav aria-label={t("chips")}>
          <ul className="flex gap-2 max-md:-mx-gutter max-md:-my-2 max-md:overflow-x-auto max-md:px-gutter max-md:py-2 md:flex-wrap md:gap-2.5">
            <li className="shrink-0">
              <a
                href={basePath}
                aria-current={filtered ? undefined : "true"}
                className={chipClass(!filtered)}
              >
                {t("all", { n: formatNumber(all.length) })}
              </a>
            </li>
            {chips.map((chip) => (
              <li key={`${chip.param}=${chip.value}`} className="shrink-0">
                <a
                  // One chip at a time: an active chip links back to the whole list.
                  href={
                    chip.active
                      ? basePath
                      : `${basePath}?${new URLSearchParams([[chip.param, chip.value]])}`
                  }
                  aria-current={chip.active ? "true" : undefined}
                  className={chipClass(chip.active)}
                >
                  {chip.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}

      {filtersAway ? (
        // The fallback cannot filter by spec (issue 1996).
        <p className="text-body text-fg-secondary">{tFilters("away")}</p>
      ) : null}

      {listing.items.length ? (
        <div className="overflow-hidden rounded-2xl border border-line-default bg-surface-card">
          {/* Explicit roles: phones and tablets change `display` on rows, which drops table semantics in WebKit. */}
          <table
            role="table"
            data-testid="price-list-table"
            className="w-full border-collapse text-start"
          >
            <caption className="sr-only">{t("caption", { category: node.name })}</caption>
            <thead role="rowgroup" className="bg-surface-page max-md:sr-only">
              <tr role="row" className={headRow}>
                <th
                  role="columnheader"
                  scope="col"
                  className={cx(th, "md:max-lg:col-span-1 lg:w-12")}
                >
                  {t("colNumber")}
                </th>
                <th role="columnheader" scope="col" className={cx(th, "md:max-lg:col-span-11")}>
                  {t("colModel")}
                </th>
                <th role="columnheader" scope="col" className={cx(th, "md:max-lg:col-span-6")}>
                  {t("colSpecs")}
                </th>
                <th role="columnheader" scope="col" className={cx(th, "md:max-lg:col-span-3")}>
                  {t("colPrice")}
                </th>
                <th role="columnheader" scope="col" className={cx(th, "md:max-lg:col-span-3")}>
                  {t("colStatus")}
                </th>
                <th role="columnheader" scope="col" className={cx(th, "max-lg:hidden")}>
                  <span className="sr-only">{t("colView")}</span>
                </th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {listing.items.map((p, i) => {
                const specs = shortSpecs(p.specs).join(" · ");
                const status = p.stock ? stockLabel[p.stock] : "";
                return (
                  <tr role="row" key={p.id} className={bodyRow}>
                    <td
                      role="cell"
                      className={cx(
                        desk,
                        "text-body text-fg-primary tabular-nums max-md:hidden md:max-lg:col-span-1",
                      )}
                    >
                      {formatNumber(listing.from + i)}
                    </td>
                    <th
                      role="rowheader"
                      scope="row"
                      className={cx(
                        desk,
                        "text-start font-normal max-md:min-w-0 max-md:flex-1 max-md:p-0 large-text:basis-full md:max-lg:col-span-11",
                      )}
                    >
                      <a
                        href={href(p.path, locale)}
                        className={cx(
                          "rounded-xs text-body-sm font-semibold text-fg-primary hover:underline md:text-body",
                          "max-md:flex max-md:min-h-11 max-md:flex-col max-md:justify-center max-md:py-3",
                          focusRing,
                        )}
                      >
                        <span>{p.title}</span>
                        {/* Phones (M28 137:1821): specs and status sit under the model. */}
                        {specs || status ? (
                          <span className="mt-0.5 block text-micro font-normal text-fg-secondary md:hidden">
                            {specs}
                            {specs && status ? " · " : null}
                            {status ? (
                              <span
                                className={
                                  p.stock === "low_stock"
                                    ? "text-status-warning-text"
                                    : p.stock === "out_of_stock"
                                      ? "text-status-danger-text"
                                      : undefined
                                }
                              >
                                {status}
                              </span>
                            ) : null}
                          </span>
                        ) : null}
                      </a>
                    </th>
                    <td
                      role="cell"
                      className={cx(
                        desk,
                        "text-body text-fg-primary max-md:hidden md:max-lg:col-span-6",
                      )}
                    >
                      {specs}
                    </td>
                    <td
                      role="cell"
                      className={cx(
                        desk,
                        "text-end whitespace-nowrap max-md:shrink-0 max-md:p-0 large-text:pb-3! md:max-lg:col-span-3 md:text-start",
                      )}
                    >
                      {p.price === null ? (
                        <span className="text-body-sm text-fg-secondary">
                          {tProduct("callForPrice")}
                        </span>
                      ) : (
                        <span className="text-body font-bold text-brand-accent-text">
                          {formatPrice(p.price)}
                          {p.perMetre ? (
                            <span className="text-caption font-normal text-fg-secondary">
                              {" "}
                              {tProduct("perMetre")}
                            </span>
                          ) : null}
                        </span>
                      )}
                    </td>
                    <td role="cell" className={cx(desk, "max-md:hidden md:max-lg:col-span-3")}>
                      {p.stock ? (
                        <StockBadge state={p.stock} variant="pill" className="whitespace-nowrap">
                          {status}
                        </StockBadge>
                      ) : null}
                    </td>
                    <td role="cell" className={cx(desk, "max-md:hidden md:max-lg:col-span-12")}>
                      <a
                        href={href(p.path, locale)}
                        aria-label={t("viewFor", { title: p.title })}
                        className={cx(
                          "tap-target inline-flex items-center gap-1 rounded-xs text-body-sm font-semibold whitespace-nowrap text-brand-primary-text hover:underline",
                          focusRing,
                        )}
                      >
                        <span>{t("view")}</span>
                        <span aria-hidden="true">→</span>
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-fg-secondary">{tCategory("emptyFiltered")}</p>
      )}

      <Pagination
        page={page}
        totalPages={listing.totalPages}
        basePath={basePath}
        query={new URLSearchParams(filterEntries(filters)).toString()}
        label={tCategory("pagination")}
        previousLabel={tCategory("previous")}
        nextLabel={tCategory("next")}
        pageLabel={tCategory("page")}
        className="self-start"
      />

      {picks.length ? (
        <section aria-labelledby="price-list-picks" className="flex flex-col gap-8 max-md:hidden">
          <h2 id="price-list-picks" className="text-h2 text-fg-primary">
            {t("picksHeading", { category: node.name, month })}
          </h2>
          <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {picks.map((pick) => (
              <li
                key={pick.path}
                data-testid="price-list-pick"
                className="flex flex-col gap-1.5 rounded-2xl border border-line-default bg-surface-card p-5"
              >
                <span className="text-body-sm font-semibold text-brand-primary-text">
                  {pick.kind === "brand"
                    ? t("pickBrand", { brand: brandName.get(pick.brand!) ?? pick.brand! })
                    : t("pickCheapest")}
                </span>
                <a
                  href={href(pick.path, locale)}
                  className={cx(
                    "rounded-xs text-body-lg font-bold text-fg-primary hover:underline",
                    focusRing,
                  )}
                >
                  {pick.title}
                </a>
                <span className="text-body-lg font-bold text-fg-primary">
                  {money(pick.price, pick.perMetre)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {faqs.length ? (
        <section
          aria-labelledby="price-list-faq"
          data-testid="price-list-faq"
          className="flex flex-col gap-4 md:gap-8"
        >
          <h2 id="price-list-faq" className="text-h3 font-bold text-fg-primary md:text-h2">
            {t("faqHeading", { category: node.name })}
          </h2>
          <div className="overflow-hidden rounded-2xl border border-line-default bg-surface-card [&>details:first-child]:border-t-0">
            <FaqItems items={faqs} plain />
          </div>
        </section>
      ) : null}
    </main>
  );
}
