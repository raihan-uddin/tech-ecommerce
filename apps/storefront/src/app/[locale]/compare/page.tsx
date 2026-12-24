import { Breadcrumb, cx, EmptyState, formatPrice, Rating } from "@technova/ui";
import { IconCompare, IconPlus } from "@technova/ui/icons";
import type { Metadata } from "next";
import { NextIntlClientProvider, type AbstractIntlMessages, type Locale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import Image from "next/image";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { CompareRemove, CompareView } from "../../../components/compare/CompareView.tsx";
import { CompareSearch } from "../../../components/compare/CompareSearch.tsx";
import { CardAdd } from "../../../components/listing/CardAdd.tsx";
import { Share } from "../../../components/product/Share.tsx";
import { NoPhoto } from "../../../components/product/NoPhoto.tsx";
import { localeUrl } from "../../../i18n/alternates.ts";
import { routing } from "../../../i18n/routing.ts";
import { siteUrl } from "../../../lib/site.ts";
import { buildCategoryTree, href, type CategoryNode } from "../../../lib/catalog/categories.ts";
import { toProductDetail } from "../../../lib/catalog/product-detail.ts";
import { toCardProduct } from "../../../lib/catalog/products.ts";
import {
  COMPARE_MAX,
  compareRow,
  comparePath,
  parseCompareIds,
  specTable,
  type CompareRow,
} from "../../../lib/compare.ts";
import { listCategories } from "../../../lib/data/categories.ts";
import { getDetailProductsByIds } from "../../../lib/data/products.ts";
import { getReviews } from "../../../lib/data/reviews.ts";
import { routes } from "../../../lib/routes.ts";
import { themeFlags } from "../../../lib/theme-preview.ts";

// Reads the request (the `ids` query), so it is never cached; see lib/static-params.ts (issue 1098).
export const dynamic = "force-dynamic";

// Compare /compare?ids=a,b,c (issue 193; T-05 198:5863, phones M12 30:15438): up to 4 products
// side by side: photo, name, price and Add to Cart, then rating, availability, brand, every spec
// any of them has (attributes, then key specs), warranty and price. Rows whose values differ are
// tinted while "Highlight differences only" is on. noindex: the indexable "X vs Y" pages are
// issue 194. The list itself lives in the browser (lib/compare-store.ts).

type Props = PageProps<"/[locale]/compare">;

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/** The table's own rows: a product spec with the same label (in any language) is left out. */
const BUILT_IN = ["rating", "availability", "brand", "warranty", "price"] as const;
/** The model: the product's name already shows it (issue 193). */
const MODEL_LABELS = ["model", "model number", "মডেল"];

/** The category every compared product is in (the first product's first one), for the trail. */
function sharedCategory(
  tree: readonly CategoryNode[],
  categoryIds: readonly (readonly string[])[],
): CategoryNode | null {
  const id = categoryIds[0]?.find((c) => categoryIds.every((ids) => ids.includes(c)));
  if (!id) return null;
  const find = (nodes: readonly CategoryNode[]): CategoryNode | null => {
    for (const n of nodes) {
      if (n.id === id) return n;
      const hit = find(n.children);
      if (hit) return hit;
    }
    return null;
  };
  return find(tree);
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "compare" });
  return { title: t("title"), robots: { index: false, follow: true } };
}

export default async function ComparePage({ params, searchParams }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  // The shop switched compare off (Theme & layout, issue 1426): the tool is closed.
  if (!(await themeFlags()).compare) notFound();
  const ids = parseCompareIds((await searchParams).ids);
  const [t, tProduct, tCart, tPdp, tCommon, tCategory, records, messages, categories] =
    await Promise.all([
      getTranslations({ locale, namespace: "compare" }),
      getTranslations({ locale, namespace: "product" }),
      getTranslations({ locale, namespace: "cart" }),
      getTranslations({ locale, namespace: "pdp" }),
      getTranslations({ locale, namespace: "common" }),
      getTranslations({ locale, namespace: "category" }),
      getDetailProductsByIds(ids),
      getMessages({ locale }),
      listCategories().catch(() => []),
    ]);
  const products = records.map((r) => ({
    detail: toProductDetail(r, locale),
    card: toCardProduct(r),
  }));
  const shown = products.map((p) => p.detail.id);
  const builtInLabels = [
    ...(
      await Promise.all(
        routing.locales.map((l) => getTranslations({ locale: l, namespace: "compare" })),
      )
    ).flatMap((tl) => BUILT_IN.map((key) => tl(key))),
    ...MODEL_LABELS,
  ];
  const category = sharedCategory(
    buildCategoryTree(categories, locale),
    products.map((p) => p.detail.categoryIds),
  );
  // Product reviews off (Theme & layout, issue 1428): no rating row.
  const showRatings = (await themeFlags()).reviews;
  const ratings = await Promise.all(
    products.map((p) =>
      getReviews(p.detail.id, p.detail.handle)
        .then((r) => r.summary)
        .catch(() => null),
    ),
  );
  const prefix = href(routes.compare, locale);
  const max = String(COMPARE_MAX);

  const stockText = (i: number) => {
    const { stock, quantity } = products[i]!.card;
    return stock === "out_of_stock"
      ? tProduct("outOfStock")
      : stock === "low_stock"
        ? quantity !== undefined
          ? tProduct("lowStock", { count: quantity })
          : tProduct("lowStockShort")
        : stock
          ? t("inStock")
          : null;
  };
  const priceText = (i: number) => {
    const { price } = products[i]!.card;
    return price === null ? tProduct("callForPrice") : formatPrice(price);
  };
  const yesNo = (bool: boolean | undefined, value: string | null) =>
    value ?? (bool === undefined ? "" : bool ? tPdp("yes") : tPdp("no"));

  const rows: (CompareRow & { cell?: (i: number) => ReactNode })[] = [
    ...(showRatings
      ? [
          {
            ...compareRow(
              t("rating"),
              ratings.map((r) => (r?.average ? `${r.average} ${r.count}` : null)),
            ),
            cell: (i: number) => {
              const r = ratings[i];
              return r?.average ? (
                <Rating
                  value={r.average}
                  count={r.count}
                  size="sm"
                  label={`${t("rating")} ${r.average}/5, ${r.count}`}
                />
              ) : (
                <span className="text-fg-muted">{t("noRating")}</span>
              );
            },
          },
        ]
      : []),
    {
      ...compareRow(
        t("availability"),
        products.map((_, i) => stockText(i)),
      ),
      cell: (i) => {
        const stock = products[i]!.card.stock;
        return (
          <span
            className={cx(
              stock === "out_of_stock"
                ? "text-status-danger-text"
                : stock === "low_stock"
                  ? "text-status-warning-text"
                  : "text-status-success-text",
            )}
          >
            {stockText(i)}
          </span>
        );
      },
    },
    compareRow(
      t("brand"),
      products.map((p) => p.detail.brand?.name ?? null),
    ),
    ...specTable(
      products.map((p) =>
        p.detail.specs
          .map((s) => ({ label: s.label, value: yesNo(s.bool, s.value) }))
          .filter((s) => s.value),
      ),
      // No row twice: the table's own rows in every language (a spec may be written in
      // English on /bn), and the model (the name shows it).
      builtInLabels,
    ),
    compareRow(
      t("warranty"),
      products.map((p) =>
        p.detail.warrantyMonths
          ? tPdp("warrantyMonths", { months: String(p.detail.warrantyMonths) })
          : null,
      ),
    ),
    compareRow(
      t("price"),
      products.map((_, i) => priceText(i)),
    ),
  ];

  // Phones: each product's value side by side under the row's label (M12).
  const valueColumns = ["grid-cols-1", "grid-cols-2", "grid-cols-3", "grid-cols-4"][
    Math.max(0, products.length - 1)
  ];
  const shareLabels = {
    share: tPdp("share"),
    whatsapp: tPdp("shareWhatsapp"),
    facebook: tPdp("shareFacebook"),
    copy: tPdp("copyLink"),
    copied: tPdp("linkCopied"),
    copyManually: tPdp("copyManually"),
    newTab: tPdp("newTab"),
    link: t("title"),
  };
  const heading = (
    <div className="flex flex-col gap-1">
      <h1 className="text-h1 text-fg-primary">{t("title")}</h1>
      <p className="text-body text-fg-secondary">{t("intro", { max })}</p>
    </div>
  );
  const cell = "border-b border-line-default px-3.5 py-2.5 align-top text-body md:px-3.5";
  // Desktop (T-05 198:5863): a line between the product columns.
  const divider = "md:border-s md:border-line-default";
  const tint =
    "group-data-[highlight=true]/compare:bg-surface-page print:group-data-[highlight=true]/compare:bg-surface-page";
  // Phones: the label column stays put while two product columns scroll (M12).
  const labelCell = cx(
    cell,
    "sticky start-0 z-10 w-24 bg-surface-card text-start text-caption font-semibold text-fg-secondary md:w-40 md:text-body lg:w-55",
  );
  const column = "min-w-32 md:min-w-0";

  return (
    <main
      id="main"
      data-print-main
      className="mx-auto flex max-w-page flex-col gap-5 px-gutter pt-5 pb-20"
    >
      <Breadcrumb
        className="max-lg:hidden"
        label={tCategory("breadcrumb")}
        items={[
          { label: tCommon("home"), href: href(routes.home, locale) },
          // Home › Compare › IP Cameras (T-05): the products' category when they share one.
          category ? { label: t("crumb"), href: prefix } : { label: t("crumb") },
          ...(category ? [{ label: category.name }] : []),
        ]}
      />
      <CompareView
        ids={shown}
        prefix={prefix}
        home={href(routes.home, locale)}
        heading={heading}
        share={
          <Share
            url={localeUrl(comparePath(shown), locale, siteUrl())}
            title={t("title")}
            labels={shareLabels}
            variant="outline"
          />
        }
        phone={{
          share: (
            <Share
              url={localeUrl(comparePath(shown), locale, siteUrl())}
              title={t("title")}
              labels={shareLabels}
              variant="icon"
            />
          ),
          cards: (
            <ul
              className={cx(
                "grid gap-2.5",
                products.length > 2 ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-2",
              )}
            >
              {products.map(({ detail: p }, i) => (
                <li
                  key={p.id}
                  className="relative flex flex-col gap-1.5 rounded-card-phone border border-line-default bg-surface-card p-2.5"
                >
                  <CompareRemove
                    id={p.id}
                    ids={shown}
                    prefix={prefix}
                    label={t("remove", { title: p.title })}
                  />
                  <span className="block aspect-101/85 w-full overflow-hidden rounded-lg">
                    {p.images[0] ? (
                      <Image
                        src={p.images[0]}
                        alt=""
                        width={320}
                        height={270}
                        sizes="45vw"
                        unoptimized={p.images[0].endsWith(".svg")}
                        className="size-full object-contain"
                      />
                    ) : (
                      <NoPhoto iconSize={20} />
                    )}
                  </span>
                  <a
                    href={href(p.path, locale)}
                    lang="en"
                    className={cx(
                      "line-clamp-2 rounded-xs text-caption font-semibold text-fg-primary hover:underline",
                      focus,
                    )}
                  >
                    {p.title}
                  </a>
                  <span className="text-body font-bold text-brand-accent-text tabular-nums">
                    {priceText(i)}
                  </span>
                </li>
              ))}
            </ul>
          ),
          rows: (
            <dl
              data-testid="compare-rows"
              className="overflow-hidden rounded-card-phone border border-line-default bg-surface-card"
            >
              {rows.map((row) => (
                <div
                  key={row.label}
                  data-differs={row.differs || undefined}
                  className={cx(
                    "flex flex-col gap-1 border-b border-line-default px-3 py-2.5 last:border-b-0",
                    // Differences are amber on phones (M12).
                    row.differs && "group-data-[highlight=true]/compare:bg-status-warning-soft",
                  )}
                >
                  <dt className="text-caption text-fg-secondary">{row.label}</dt>
                  <dd className={cx("grid gap-3 text-body text-fg-primary", valueColumns)}>
                    {row.values.map((value, i) => (
                      <span key={shown[i]} className="min-w-0 break-words">
                        {row.cell ? (
                          row.cell(i)
                        ) : value ? (
                          value
                        ) : (
                          <span className="text-fg-muted">
                            <span aria-hidden>—</span>
                            <span className="sr-only">{t("notStated")}</span>
                          </span>
                        )}
                      </span>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          ),
        }}
        labels={{
          differencesOnly: t("differencesOnly"),
          print: t("print"),
          clearAll: t("clearAll"),
          phoneTitle: t("phoneTitle", { n: String(products.length) }),
          phoneDifferences: t("phoneDifferences"),
          back: t("back"),
        }}
      >
        {products.length ? (
          <NextIntlClientProvider
            messages={{ cart: (messages as { cart: AbstractIntlMessages }).cart }}
          >
            {/* Tablets and desktops (T-05); phones have the cards and stacked rows above (M12). */}
            <div className="overflow-x-auto rounded-card border border-line-default bg-surface-card max-md:hidden print:block">
              <table data-testid="compare-table" className="w-full border-collapse md:table-fixed">
                <thead>
                  <tr>
                    <td className={cx(labelCell, "align-top")}>
                      <p className="mb-3 text-body font-semibold text-fg-primary max-md:text-caption">
                        {t("selected", { count: products.length, n: String(products.length) })}
                      </p>
                      <CompareSearch
                        ids={shown}
                        prefix={prefix}
                        locale={locale}
                        labels={{
                          placeholder: t("searchPlaceholder"),
                          label: t("searchLabel"),
                          noMatches: t("noMatches"),
                        }}
                        className="max-md:hidden"
                      />
                    </td>
                    {products.map(({ detail: p, card }, i) => (
                      <th
                        key={p.id}
                        scope="col"
                        className={cx(cell, column, divider, "relative text-start font-normal")}
                      >
                        <CompareRemove
                          id={p.id}
                          ids={shown}
                          prefix={prefix}
                          label={t("remove", { title: p.title })}
                        />
                        <div className="flex flex-col gap-3 pt-6">
                          <span className="mx-auto block aspect-101/85 w-full max-w-35">
                            {p.images[0] ? (
                              <Image
                                src={p.images[0]}
                                alt=""
                                width={256}
                                height={216}
                                sizes="(min-width: 48rem) 140px, 30vw"
                                unoptimized={p.images[0].endsWith(".svg")}
                                className="size-full object-contain"
                              />
                            ) : (
                              <NoPhoto label={tProduct("noPhoto")} />
                            )}
                          </span>
                          <a
                            href={href(p.path, locale)}
                            lang="en"
                            className={cx(
                              "rounded-xs text-caption font-semibold text-fg-primary hover:underline md:text-body",
                              focus,
                            )}
                          >
                            {p.title}
                          </a>
                          <span className="text-body font-bold text-fg-primary tabular-nums md:text-h3">
                            {priceText(i)}
                          </span>
                          {card.price !== null &&
                          card.stock !== "out_of_stock" &&
                          !card.hasOptions ? (
                            <div className="print:hidden">
                              <CardAdd
                                productId={card.id}
                                variantId={card.variantId}
                                quantity={card.minQuantity}
                                label={tProduct("addToCart")}
                                shortLabel={tProduct("add")}
                                ariaLabel={tProduct("addToCartFor", { title: p.title })}
                                errorLabel={tProduct("addError")}
                                stockLabel={tCart("stock")}
                                addedLabel={tCart("added")}
                              />
                            </div>
                          ) : null}
                        </div>
                      </th>
                    ))}
                    {products.length < COMPARE_MAX ? (
                      <td className={cx(cell, divider, "align-middle max-md:hidden print:hidden")}>
                        <div className="flex flex-col items-center gap-2 text-center">
                          <span className="flex size-12 items-center justify-center rounded-full border border-dashed border-brand-primary text-brand-primary-text">
                            <IconPlus size={20} />
                          </span>
                          <span className="text-body font-semibold text-brand-primary-text">
                            {t("addProduct")}
                          </span>
                          <span className="text-caption text-fg-muted">{t("addHint")}</span>
                        </div>
                      </td>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr
                      key={row.label}
                      data-differs={row.differs || undefined}
                      className={row.differs ? tint : undefined}
                    >
                      <th scope="row" className={cx(labelCell, row.differs && tint)}>
                        {row.label}
                      </th>
                      {row.values.map((value, i) => (
                        <td key={shown[i]} className={cx(cell, column, divider, "text-fg-primary")}>
                          {row.cell ? (
                            row.cell(i)
                          ) : value ? (
                            value
                          ) : (
                            <span className="text-fg-muted">
                              <span aria-hidden>—</span>
                              <span className="sr-only">{t("notStated")}</span>
                            </span>
                          )}
                        </td>
                      ))}
                      {products.length < COMPARE_MAX ? (
                        <td className={cx(cell, divider, "max-md:hidden print:hidden")} />
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="flex items-center gap-2 text-caption text-fg-secondary max-md:hidden">
              <span
                aria-hidden
                className="size-3.5 rounded-xs border border-line-default bg-surface-page"
              />
              {t("legend")}
            </p>
          </NextIntlClientProvider>
        ) : (
          <EmptyState
            className="rounded-card border border-line-default bg-surface-card"
            icon={<IconCompare size={24} />}
            title={t("emptyTitle")}
            description={t("emptyText", { max })}
          />
        )}
      </CompareView>
    </main>
  );
}
