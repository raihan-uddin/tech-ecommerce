import {
  Breadcrumb,
  ButtonLink,
  cx,
  formatDate,
  formatPrice,
  StockBadge,
  type StockState,
} from "@technova/ui";
import { IconCheck, IconMinus, IconPlus } from "@technova/ui/icons";
import type { Metadata } from "next";
import { NextIntlClientProvider, type AbstractIntlMessages, type Locale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import Image from "next/image";
import { notFound, permanentRedirect } from "next/navigation";
import { cache } from "react";
import { CardAdd } from "../../../../components/listing/CardAdd.tsx";
import { NoPhoto } from "../../../../components/product/NoPhoto.tsx";
import { localePath, localeUrl, pageAlternates } from "../../../../i18n/alternates.ts";
import { routing } from "../../../../i18n/routing.ts";
import { href } from "../../../../lib/catalog/categories.ts";
import {
  cheaper,
  comparisonIndexable,
  matchComparison,
  relatedComparisons,
  vsSpecRows,
  type VsRow,
} from "../../../../lib/catalog/comparisons.ts";
import { toProductDetail } from "../../../../lib/catalog/product-detail.ts";
import { productNoindex, toCardProduct } from "../../../../lib/catalog/products.ts";
import { getComparisons } from "../../../../lib/data/comparisons.ts";
import { getProduct } from "../../../../lib/data/products.ts";
import { socialMetadata } from "../../../../lib/seo-metadata.ts";
import { site, siteUrl } from "../../../../lib/site.ts";
import { breadcrumbListJsonLd } from "../../../../lib/structured-data.ts";

// "X vs Y" comparison page /compare/{a}-vs-{b} (issue 194; F-49 252:60422, phones M29 137:1904,
// tablets T49 171:6245): the staff's short answer with a byline, both products with live price,
// stock and Add to Cart, the specs side by side, each product's pros and cons, and related
// comparisons. Only what the shop can stand behind is marked: "Best value" and the price row's
// winner go to the lower price; Figma's "Best performance", per-row spec winners, game fps rows
// and FAQ have nothing behind them and are left out. The reverse order 301s to the canonical
// path; indexable only while both products' own pages are.

type Props = PageProps<"/[locale]/compare/[slug]">;

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

const load = cache(async (locale: Locale, slug: string) => {
  const found = matchComparison(await getComparisons(), slug);
  if (!found) notFound();
  if ("redirect" in found) permanentRedirect(localePath(found.redirect, locale));
  const { comparison } = found;
  const records = await Promise.all([getProduct(comparison.a), getProduct(comparison.b)]);
  if (!records[0] || !records[1]) notFound();
  const products = records.map((r) => ({
    record: r!,
    detail: toProductDetail(r!, locale),
    card: toCardProduct(r!),
  })) as [Loaded, Loaded];
  const indexable = comparisonIndexable(
    productNoindex(products[0].record),
    productNoindex(products[1].record),
  );
  return { comparison, products, indexable };
});

type Loaded = {
  record: NonNullable<Awaited<ReturnType<typeof getProduct>>>;
  detail: ReturnType<typeof toProductDetail>;
  card: ReturnType<typeof toCardProduct>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale: raw, slug } = await params;
  const locale = raw as Locale;
  const { comparison, products, indexable } = await load(locale, slug);
  const t = await getTranslations({ locale, namespace: "comparison" });
  const title = t("title", { a: products[0].detail.title, b: products[1].detail.title });
  const description = comparison.verdict[locale].slice(0, 160);
  const origin = siteUrl();
  return {
    title,
    description,
    // No hreflang set on a noindex page.
    alternates: pageAlternates(comparison.path, locale, origin, indexable ? routing.locales : []),
    ...socialMetadata({
      title,
      description,
      url: localeUrl(comparison.path, locale, origin),
      image: products[0].detail.images[0],
      siteName: site.name,
      locale,
    }),
    ...(indexable ? {} : { robots: { index: false, follow: true } }),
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

export default async function ComparisonPage({ params }: Props) {
  const { locale: raw, slug } = await params;
  const locale = raw as Locale;
  setRequestLocale(locale);
  const [{ comparison, products }, list, t, tProduct, tCommon, tCategory, tPdp, messages] =
    await Promise.all([
      load(locale, slug),
      getComparisons(),
      getTranslations({ locale, namespace: "comparison" }),
      getTranslations({ locale, namespace: "product" }),
      getTranslations({ locale, namespace: "common" }),
      getTranslations({ locale, namespace: "category" }),
      getTranslations({ locale, namespace: "pdp" }),
      getMessages({ locale }),
    ]);
  const [a, b] = products;
  const names = { a: a.detail.title, b: b.detail.title };
  const origin = siteUrl();
  const best = cheaper(a.card.price, b.card.price);
  const crumbs = [
    { name: tCommon("home"), path: "/" },
    { name: t("short", names), path: comparison.path },
  ];
  const updated = comparison.updatedAt ? formatDate(comparison.updatedAt, locale) : null;

  const stockText = (p: Loaded) =>
    p.card.stock === "out_of_stock"
      ? tProduct("outOfStock")
      : p.card.stock === "low_stock"
        ? p.card.quantity !== undefined
          ? tProduct("lowStock", { count: p.card.quantity })
          : tProduct("lowStockShort")
        : p.card.stock
          ? tProduct("inStock")
          : null;
  const priceText = (p: Loaded) =>
    p.card.price === null ? tProduct("callForPrice") : formatPrice(p.card.price);
  const specText = (s: { value: string | null; bool?: boolean }) =>
    s.value ?? (s.bool === undefined ? "" : s.bool ? tPdp("yes") : tPdp("no"));
  const specsOf = (p: Loaded) =>
    p.detail.specs.map((s) => ({ label: s.label, value: specText(s) })).filter((s) => s.value);
  const rows: VsRow[] = [
    ...vsSpecRows(specsOf(a), specsOf(b)),
    {
      label: t("warranty"),
      values: [a, b].map((p) =>
        p.detail.warrantyMonths
          ? tPdp("warrantyMonths", { months: String(p.detail.warrantyMonths) })
          : null,
      ) as [string | null, string | null],
    },
    {
      label: t("price"),
      values: [priceText(a), priceText(b)],
      ...(best === undefined ? {} : { winner: best }),
    },
  ];
  const related = relatedComparisons(list, comparison);

  const article = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: t("title", names),
    inLanguage: locale,
    mainEntityOfPage: localeUrl(comparison.path, locale, origin),
    ...(comparison.updatedAt ? { dateModified: comparison.updatedAt } : {}),
    author: {
      "@type": "Person",
      name: comparison.author.name,
      ...(comparison.author.url ? { url: comparison.author.url } : {}),
    },
    publisher: { "@type": "Organization", name: site.name, url: origin },
    about: [a, b].map((p) => ({
      "@type": "Product",
      name: p.detail.title,
      url: localeUrl(p.detail.path, locale, origin),
    })),
  };

  const productCard = (p: Loaded, i: 0 | 1) => (
    <article
      key={p.detail.id}
      className="flex items-center gap-5 rounded-card border border-line-default bg-surface-card p-6 max-md:flex-col max-md:items-stretch max-md:gap-3 max-md:rounded-card-phone max-md:p-3"
    >
      <span className="block aspect-101/85 w-40 shrink-0 max-md:w-full">
        {p.detail.images[0] ? (
          <Image
            src={p.detail.images[0]}
            alt=""
            width={320}
            height={270}
            sizes="(min-width: 48rem) 160px, 45vw"
            unoptimized={p.detail.images[0].endsWith(".svg")}
            className="size-full object-contain"
          />
        ) : (
          <NoPhoto label={tProduct("noPhoto")} />
        )}
      </span>
      <div className="flex min-w-0 flex-col gap-2">
        {best === i ? (
          <span
            data-testid="best-value"
            className="self-start rounded-full bg-status-success-soft px-2.5 py-1 text-caption font-semibold text-status-success-text"
          >
            {t("bestValue")}
          </span>
        ) : null}
        <h2 className="text-body font-semibold text-fg-primary md:text-h3">
          <a href={href(p.detail.path, locale)} className={cx("rounded-xs hover:underline", focus)}>
            {p.detail.title}
          </a>
        </h2>
        <p className="text-h3 font-bold text-brand-accent-text tabular-nums">{priceText(p)}</p>
        {p.card.stock && stockText(p) ? (
          <StockBadge state={p.card.stock as StockState}>{stockText(p)}</StockBadge>
        ) : null}
        {p.detail.content.bestFor.length ? (
          <p className="text-caption text-fg-secondary max-md:hidden">
            {p.detail.content.bestFor.join(" · ")}
          </p>
        ) : null}
        {p.card.price !== null && p.card.stock !== "out_of_stock" && !p.card.hasOptions ? (
          <div className="w-fit max-md:w-full">
            <CardAdd
              productId={p.card.id}
              variantId={p.card.variantId}
              quantity={p.card.minQuantity}
              label={tProduct("addToCart")}
              shortLabel={tProduct("add")}
              ariaLabel={tProduct("addToCartFor", { title: p.detail.title })}
              errorLabel={tProduct("addError")}
            />
          </div>
        ) : (
          <ButtonLink href={href(p.detail.path, locale)} variant="secondary" className="w-fit">
            {t("viewProduct")}
          </ButtonLink>
        )}
      </div>
    </article>
  );

  const cell = "border-b border-line-default px-5 py-3 text-body align-top max-md:px-3";

  return (
    <main id="main" className="mx-auto flex max-w-page flex-col gap-6 px-gutter pt-5 pb-20">
      {jsonLd(breadcrumbListJsonLd(crumbs, locale, origin))}
      {jsonLd(article)}
      <Breadcrumb
        className="max-lg:hidden"
        label={tCategory("breadcrumb")}
        items={[{ label: crumbs[0]!.name, href: href("/", locale) }, { label: crumbs[1]!.name }]}
      />
      <header className="flex max-w-3xl flex-col gap-2">
        <h1 className="text-h1 text-fg-primary">{t("title", names)}</h1>
        <p className="text-caption text-fg-secondary">
          {comparison.author.url ? (
            <a
              href={comparison.author.url}
              rel="author noopener"
              className={cx("rounded-xs underline", focus)}
            >
              {t("by", { author: comparison.author.name })}
            </a>
          ) : (
            t("by", { author: comparison.author.name })
          )}
          {updated ? <> · {t("updated", { date: updated })}</> : null}
        </p>
      </header>

      <section
        aria-labelledby="short-answer"
        className="flex flex-col gap-1.5 rounded-card bg-brand-primary-soft p-5 max-md:rounded-card-phone max-md:p-4"
      >
        <h2 id="short-answer" className="text-caption font-semibold text-brand-primary-text">
          {t("shortAnswer")}
        </h2>
        <p data-testid="verdict" className="text-body text-fg-primary">
          {comparison.verdict[locale]}
        </p>
      </section>

      <NextIntlClientProvider
        messages={{ cart: (messages as { cart: AbstractIntlMessages }).cart }}
      >
        <div className="grid grid-cols-2 gap-6 max-md:gap-3">
          {productCard(a, 0)}
          {productCard(b, 1)}
        </div>
      </NextIntlClientProvider>

      <section aria-labelledby="specs" className="flex flex-col gap-3">
        <div className="flex flex-col gap-0.5">
          <h2 id="specs" className="text-h2 text-fg-primary">
            {t("specs")}
          </h2>
          {best === undefined ? null : (
            <p className="text-caption text-fg-secondary">{t("specsNote")}</p>
          )}
        </div>
        <div className="overflow-hidden rounded-card border border-line-default bg-surface-card max-md:rounded-card-phone">
          <table data-testid="vs-table" className="w-full table-fixed border-collapse">
            <thead>
              <tr>
                <th
                  scope="col"
                  className={cx(
                    cell,
                    "w-1/4 text-start text-caption text-fg-secondary max-md:w-1/3",
                  )}
                >
                  {t("spec")}
                </th>
                {[a, b].map((p) => (
                  <th
                    key={p.detail.id}
                    scope="col"
                    className={cx(cell, "text-start text-caption font-semibold text-fg-secondary")}
                  >
                    {p.detail.title}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.label}>
                  <th scope="row" className={cx(cell, "text-start font-semibold text-fg-primary")}>
                    {row.label}
                  </th>
                  {row.values.map((value, i) => (
                    <td
                      key={i}
                      data-winner={row.winner === i || undefined}
                      className={cx(
                        cell,
                        "text-fg-primary",
                        row.winner === i &&
                          "bg-status-success-soft font-semibold text-status-success-text",
                      )}
                    >
                      {value ? (
                        <span className="inline-flex items-center gap-1">
                          {row.winner === i ? <IconCheck size={14} /> : null}
                          {value}
                          {row.winner === i ? (
                            <span className="sr-only"> ({t("lower")})</span>
                          ) : null}
                        </span>
                      ) : (
                        <span className="text-fg-muted">
                          <span aria-hidden>—</span>
                          <span className="sr-only">{t("notStated")}</span>
                        </span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {[a, b].some((p) => p.detail.content.pros.length || p.detail.content.cons.length) ? (
        <div className="grid grid-cols-2 gap-6 max-md:grid-cols-1 max-md:gap-3">
          {[a, b].map((p) =>
            p.detail.content.pros.length || p.detail.content.cons.length ? (
              <section
                key={p.detail.id}
                className="flex flex-col gap-3 rounded-card border border-line-default bg-surface-card p-6 max-md:rounded-card-phone max-md:p-4"
              >
                <h2 className="text-h3 text-fg-primary">
                  {t("prosCons", { product: p.detail.title })}
                </h2>
                <ul className="flex flex-col gap-1.5 text-body">
                  {p.detail.content.pros.map((x) => (
                    <li key={`p-${x}`} className="flex gap-2 text-status-success-text">
                      <IconPlus size={14} className="mt-1" />
                      <span className="sr-only">{t("pro")}: </span>
                      {x}
                    </li>
                  ))}
                  {p.detail.content.cons.map((x) => (
                    <li key={`c-${x}`} className="flex gap-2 text-status-danger-text">
                      <IconMinus size={14} className="mt-1" />
                      <span className="sr-only">{t("con")}: </span>
                      {x}
                    </li>
                  ))}
                </ul>
              </section>
            ) : (
              <div key={p.detail.id} className="max-md:hidden" />
            ),
          )}
        </div>
      ) : null}

      <section
        aria-label={t("writtenBy")}
        className="flex items-center gap-4 rounded-card border border-line-default bg-surface-card p-5 max-md:rounded-card-phone"
      >
        <span
          aria-hidden
          className="flex size-12 shrink-0 items-center justify-center rounded-full bg-brand-primary text-body font-semibold text-brand-on-primary"
        >
          {[...comparison.author.name.trim()][0]?.toUpperCase()}
        </span>
        <p className="flex flex-1 flex-col">
          <span className="text-caption text-fg-secondary">{t("writtenBy")}</span>
          <span className="text-body font-semibold text-fg-primary">{comparison.author.name}</span>
        </p>
        {comparison.author.url ? (
          <a
            href={comparison.author.url}
            rel="author noopener"
            className={cx("rounded-xs text-body font-semibold text-brand-primary-text", focus)}
          >
            {t("authorLink")}
          </a>
        ) : null}
      </section>

      {related.length ? (
        <section aria-labelledby="related" className="flex flex-col gap-3">
          <h2 id="related" className="text-h2 text-fg-primary">
            {t("related")}
          </h2>
          <ul className="flex flex-wrap gap-2">
            {related.map((r) => (
              <li key={r.path}>
                <a
                  href={href(r.path, locale)}
                  className={cx(
                    "inline-flex min-h-11 items-center rounded-full border border-line-default bg-surface-card px-4 text-caption font-semibold text-fg-primary hover:border-brand-primary md:min-h-9",
                    focus,
                  )}
                >
                  {t("short", { a: r.titles[0], b: r.titles[1] })}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  );
}
