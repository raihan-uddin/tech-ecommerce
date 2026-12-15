import { Breadcrumb, cx, formatNumber } from "@technova/ui";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { cache } from "react";
import { BrandSearchInput } from "../../../components/brands/BrandSearchInput.tsx";
import { localeUrl, pageAlternates } from "../../../i18n/alternates.ts";
import { routing } from "../../../i18n/routing.ts";
import {
  BRAND_LETTERS,
  brandGroups,
  brandLetterId,
  brandProductCounts,
  brandSearchQuery,
  type BrandIndexItem,
} from "../../../lib/catalog/brand-hub.ts";
import { href } from "../../../lib/catalog/categories.ts";
import { listBrands } from "../../../lib/data/facets.ts";
import { listProductsForSitemap } from "../../../lib/data/products.ts";
import { brandPath, brandsPath } from "../../../lib/routes.ts";
import { socialMetadata } from "../../../lib/seo-metadata.ts";
import { site, siteUrl } from "../../../lib/site.ts";
import { breadcrumbListJsonLd } from "../../../lib/structured-data.ts";

// All Brands (F-09 252:44101). A–Z from the catalogue. No "official partner" row: a brand has
// no partner flag. The count on each card is how many products it has. A brand with none is
// left out, because its page is a 404.

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

type Props = PageProps<"/[locale]/brands">;

const loadIndex = cache(async (locale: Locale, rawQuery: string | string[] | undefined) => {
  const query = brandSearchQuery(rawQuery);
  const [brands, products] = await Promise.all([listBrands(), listProductsForSitemap()]);
  const counts = brandProductCounts(products.map((p) => ({ brandHandle: p.brand?.handle })));
  const items: BrandIndexItem[] = brands.flatMap((b) => {
    const count = counts.get(b.handle) ?? 0;
    return count > 0 ? [{ name: b.name, handle: b.handle, count }] : [];
  });
  return { locale, query, total: items.length, ...brandGroups(items, query) };
});

async function load(params: Props["params"], searchParams: Props["searchParams"]) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  return loadIndex(locale as Locale, query.q);
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale, query, total } = await load(params, searchParams);
  const t = await getTranslations({ locale, namespace: "brand" });
  const title = t("allBrands");
  const description = t("allBrandsMeta", { count: formatNumber(total), store: site.name });
  const origin = siteUrl();
  return {
    title,
    description,
    alternates: pageAlternates(brandsPath, locale, origin, query ? [] : routing.locales),
    ...socialMetadata({
      locale,
      title,
      description,
      url: localeUrl(brandsPath, locale, origin),
      siteName: site.name,
    }),
    // A name search is a filter: noindex, canonical on the plain index (technical-seo-spec §5).
    ...(query ? { robots: { index: false, follow: true } } : {}),
  };
}

function jsonLd(data: unknown) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}

export default async function BrandsPage({ params, searchParams }: Props) {
  const { locale, query, total, groups } = await load(params, searchParams);
  setRequestLocale(locale);
  const [t, tCategory, tCommon, messages] = await Promise.all([
    getTranslations({ locale, namespace: "brand" }),
    getTranslations({ locale, namespace: "category" }),
    getTranslations({ locale, namespace: "common" }),
    getMessages({ locale }),
  ]);
  const origin = siteUrl();
  const basePath = href(brandsPath, locale);
  const shown = groups.flatMap((g) => g.brands);
  const active = new Set(groups.map((g) => g.letter));
  const letters = [...(active.has("#") ? ["#"] : []), ...BRAND_LETTERS];

  return (
    <main id="main" className="mx-auto flex max-w-page flex-col gap-6 px-gutter py-5 md:gap-8">
      {jsonLd(
        breadcrumbListJsonLd(
          [
            { name: tCommon("home"), path: "/" },
            { name: t("allBrands"), path: brandsPath },
          ],
          locale,
          origin,
        ),
      )}
      {jsonLd({
        "@context": "https://schema.org",
        "@type": "ItemList",
        numberOfItems: shown.length,
        itemListElement: shown.map((b, i) => ({
          "@type": "ListItem",
          position: i + 1,
          name: b.name,
          url: localeUrl(brandPath(b.handle), locale, origin),
        })),
      })}

      <Breadcrumb
        label={tCategory("breadcrumb")}
        items={[{ label: tCommon("home"), href: href("/", locale) }, { label: t("allBrands") }]}
      />

      <header className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div className="flex flex-col gap-1">
          <h1 className="text-h2 text-fg-primary md:text-h1">{t("allBrands")}</h1>
          {total ? (
            <p className="text-body text-fg-secondary">
              {t("shopFrom", { count: total, n: formatNumber(total) })}
            </p>
          ) : null}
        </div>
        <form
          action={basePath}
          method="get"
          role="search"
          aria-label={t("searchBrands")}
          className="flex w-full max-w-90"
        >
          <label htmlFor="brand-search" className="sr-only">
            {t("searchBrands")}
          </label>
          {/* Only the two strings the field writes (issue 1279) go to the browser. */}
          <NextIntlClientProvider
            messages={{
              brand: {
                noBrandMatch: messages.brand.noBrandMatch,
                brandsFound: messages.brand.brandsFound,
              },
            }}
          >
            <BrandSearchInput defaultValue={query} label={t("searchBrands")} />
          </NextIntlClientProvider>
          <button
            type="submit"
            className={cx(
              "min-h-11 shrink-0 rounded-r-lg bg-brand-primary px-4 text-body font-medium text-brand-on-primary",
              focusRing,
            )}
          >
            {t("searchBrandsSubmit")}
          </button>
        </form>
      </header>

      {query ? (
        <p>
          <a
            href={basePath}
            className={cx("tap-target text-body text-brand-primary-text", focusRing)}
          >
            {t("clearSearch")}
          </a>
        </p>
      ) : null}

      {total && letters.length ? (
        <nav aria-label={t("letterNav")}>
          <ul className="flex flex-wrap gap-2">
            {letters.map((letter) => {
              const on = active.has(letter);
              const label = letter === "#" ? t("otherLetter") : t("letterGroup", { letter });
              return (
                <li key={letter} data-brand-letter={letter}>
                  {on ? (
                    <a
                      href={`#${brandLetterId(letter)}`}
                      aria-label={label}
                      className={cx(
                        "flex size-11 items-center justify-center rounded-full border border-line-default bg-surface-card text-body font-medium text-fg-primary",
                        focusRing,
                      )}
                    >
                      <span aria-hidden="true">{letter}</span>
                    </a>
                  ) : (
                    <span className="flex size-11 items-center justify-center rounded-full border border-line-default text-body text-fg-muted">
                      <span className="sr-only">{label}, </span>
                      {letter}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </nav>
      ) : null}

      {/* Filled in by BrandSearchInput when typing matches nothing (issue 1279). */}
      <p id="brand-empty" hidden className="text-body text-fg-secondary" />

      {shown.length ? (
        <div className="flex flex-col gap-8">
          {groups.map((group) => {
            const id = brandLetterId(group.letter);
            const label =
              group.letter === "#" ? t("otherLetter") : t("letterGroup", { letter: group.letter });
            return (
              <section
                key={group.letter}
                aria-labelledby={id}
                data-brand-group={group.letter}
                className="scroll-mt-40"
              >
                <div className="flex flex-col gap-4 md:flex-row md:items-start">
                  <h2
                    id={id}
                    className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-brand-primary-soft text-h2 text-fg-primary"
                  >
                    <span className="sr-only">{label}</span>
                    <span aria-hidden="true">{group.letter}</span>
                  </h2>
                  <ul className="grid flex-1 grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
                    {group.brands.map((b) => (
                      <li key={b.handle} data-brand-name={b.name}>
                        <a
                          href={href(brandPath(b.handle), locale)}
                          className={cx(
                            "flex min-h-12 items-center justify-between gap-3 rounded-lg border border-line-default bg-surface-card px-4",
                            focusRing,
                          )}
                        >
                          <span className="text-body font-medium text-fg-primary">{b.name} </span>
                          <span className="text-caption text-fg-secondary">
                            {formatNumber(b.count)}
                            <span className="sr-only">
                              {" "}
                              {t(b.count === 1 ? "productsLabelOne" : "productsLabel")}
                            </span>
                          </span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <p className="text-body text-fg-secondary">
          {query ? t("noBrandMatch", { query }) : t("noBrands")}
        </p>
      )}
    </main>
  );
}
