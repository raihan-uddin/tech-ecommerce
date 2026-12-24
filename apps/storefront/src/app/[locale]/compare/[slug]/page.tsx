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
import { localePath, localeUrl } from "../../../../i18n/alternates.ts";
import { routing } from "../../../../i18n/routing.ts";
import { href } from "../../../../lib/catalog/categories.ts";
import {
  cheaper,
  comparisonIndexable,
  hasWrittenContent,
  matchComparison,
  readMinutes,
  relatedComparisons,
  vsSpecRows,
  type ComparisonBadge,
  type VsRow,
} from "../../../../lib/catalog/comparisons.ts";
import { seoName, toProductDetail } from "../../../../lib/catalog/product-detail.ts";
import { productNoindex, toCardProduct } from "../../../../lib/catalog/products.ts";
import { getComparisons } from "../../../../lib/data/comparisons.ts";
import { getProduct } from "../../../../lib/data/products.ts";
import { getBusinessSettings } from "../../../../lib/data/settings.ts";
import { tags } from "../../../../lib/data/tags.ts";
import { routes } from "../../../../lib/routes.ts";
import { themeFlags } from "../../../../lib/theme-preview.ts";
import { socialMetadata } from "../../../../lib/seo-metadata.ts";
import { excerpt, fitTitle } from "../../../../lib/seo-fit.ts";
import { site, siteUrl } from "../../../../lib/site.ts";
import { breadcrumbListJsonLd, businessName } from "../../../../lib/structured-data.ts";
import { siteAlternates } from "../../../../lib/bangla-site.ts";

// "X vs Y" comparison page /compare/{a}-vs-{b} (issue 194; F-49 252:60422, tablets T49 171:6245,
// phones M29 137:1904): the staff's short answer with a byline (read time, prices checked today),
// both products with their badge ("Best value" / "Best performance"), "Best for", live price,
// stock and Add to Cart (not on phones), the specs side by side with the winner of every row that
// has a rule (a number attribute marked higher or lower is better in admin, and the lower price),
// each product's pros and cons, "Our verdict", the author card and related comparisons. The page's
// own words come from admin (`content`); before staff write them it shows the products' own pros
// and cons and "Best value" for the lower price, and stays out of search. The reverse order 301s
// to the canonical path; indexable only once written and while both products' own pages are.

type Props = PageProps<"/[locale]/compare/[slug]">;

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

const load = cache(async (locale: Locale, slug: string) => {
  const found = matchComparison(await getComparisons(), slug);
  if (!found) notFound();
  if ("redirect" in found) permanentRedirect(localePath(found.redirect, locale));
  const { comparison } = found;
  // `listing`: an attribute's winner rule edited in admin drops it, so winners follow promptly.
  const records = await Promise.all([
    getProduct(comparison.a, [tags.listing]),
    getProduct(comparison.b, [tags.listing]),
  ]);
  if (!records[0] || !records[1]) notFound();
  const products = records.map((r) => ({
    record: r!,
    detail: toProductDetail(r!, locale),
    card: toCardProduct(r!),
  })) as [Loaded, Loaded];
  const indexable = comparisonIndexable(
    productNoindex(products[0].record),
    productNoindex(products[1].record),
    hasWrittenContent(comparison),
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
  const [a, b] = [products[0].detail, products[1].detail];
  // The full names first; brand and model alone when that is too long (issue 1645).
  const { text: title, title: titleTag } = fitTitle(
    [
      t("title", { a: a.title, b: b.title }),
      t("short", { a: a.title, b: b.title }),
      t("title", { a: seoName(a), b: seoName(b) }),
      t("short", { a: seoName(a), b: seoName(b) }),
    ],
    site.name,
  );
  const description = excerpt(comparison.verdict[locale]);
  const origin = siteUrl();
  return {
    title: titleTag,
    description,
    // No hreflang set on a noindex page.
    alternates: await siteAlternates(
      comparison.path,
      locale,
      origin,
      indexable ? routing.locales : [],
    ),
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

/** A row of the spec table; the price row's winner is read out as "lower price". */
type Row = VsRow & { price?: boolean };

export default async function ComparisonPage({ params }: Props) {
  const { locale: raw, slug } = await params;
  const locale = raw as Locale;
  setRequestLocale(locale);
  const [
    { comparison, products },
    list,
    t,
    tProduct,
    tCart,
    tCommon,
    tCategory,
    tPdp,
    messages,
    business,
  ] = await Promise.all([
    load(locale, slug),
    getComparisons(),
    getTranslations({ locale, namespace: "comparison" }),
    getTranslations({ locale, namespace: "product" }),
    getTranslations({ locale, namespace: "cart" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "category" }),
    getTranslations({ locale, namespace: "pdp" }),
    getMessages({ locale }),
    getBusinessSettings(),
  ]);
  const [a, b] = products;
  const names = { a: a.detail.title, b: b.detail.title };
  const origin = siteUrl();
  const best = cheaper(a.card.price, b.card.price);
  const content = comparison.content;
  // The compare tool is left out of the trail while the shop has it off (issue 1426).
  const tool = (await themeFlags()).compare;
  const crumbs = [
    { name: tCommon("home"), path: "/" },
    ...(tool ? [{ name: t("compare"), path: routes.compare }] : []),
    { name: t("short", names), path: comparison.path },
  ];
  const updated = comparison.updatedAt ? formatDate(comparison.updatedAt, locale) : null;

  // The staff's words in this language; an empty Bangla text shows the English one, marked so.
  const pick = (text: { en: string; bn: string }) =>
    locale === "bn" && text.bn ? { text: text.bn, lang: "bn" } : { text: text.en, lang: "en" };
  const pickList = (l: { en: string[]; bn: string[] }) =>
    locale === "bn" && l.bn.length ? { items: l.bn, lang: "bn" } : { items: l.en, lang: "en" };
  const sideOf = (i: 0 | 1) => (content ? (i === 0 ? content.a : content.b) : null);
  // Badges: the staff's choice once written; before that, "Best value" for the lower price.
  const badgeOf = (i: 0 | 1): ComparisonBadge | null =>
    content ? sideOf(i)!.badge : best === i ? "best_value" : null;
  const prosOf = (p: Loaded, i: 0 | 1) => {
    const side = sideOf(i);
    if (side && (side.pros.en.length || side.cons.en.length)) {
      return { pros: pickList(side.pros), cons: pickList(side.cons) };
    }
    return {
      pros: { items: p.detail.content.pros, lang: "en" },
      cons: { items: p.detail.content.cons, lang: "en" },
    };
  };
  const bestForOf = (p: Loaded, i: 0 | 1) => {
    const side = sideOf(i);
    if (side?.bestFor.en) return pick(side.bestFor);
    return p.detail.content.bestFor.length
      ? { text: p.detail.content.bestFor.join(" · "), lang: "en" }
      : null;
  };
  const ourVerdict = content?.ourVerdict.en ? pick(content.ourVerdict) : null;
  // A saved author name that cannot be shown (issue 1736): the shop signs the page, without the
  // person's link, role and description.
  const person = comparison.author.name;
  const author = person ?? businessName(business, site.name, locale);
  const authorUrl = person ? comparison.author.url : null;
  const authorRole = person && content?.authorRole.en ? pick(content.authorRole) : null;
  const authorBio = person && content?.authorBio.en ? pick(content.authorBio) : null;
  const minutes = readMinutes([
    comparison.verdict[locale],
    ourVerdict?.text ?? "",
    ...[0, 1].flatMap((i) => {
      const pc = prosOf(products[i as 0 | 1], i as 0 | 1);
      return [
        ...pc.pros.items,
        ...pc.cons.items,
        bestForOf(products[i as 0 | 1], i as 0 | 1)?.text ?? "",
      ];
    }),
  ]);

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
    p.detail.specs
      .map((s) => ({
        label: s.label,
        value: specText(s),
        ...(s.number !== undefined && s.better ? { number: s.number, better: s.better } : {}),
      }))
      .filter((s) => s.value);
  const rows: Row[] = [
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
      price: true,
      ...(best === undefined ? {} : { winner: best }),
    },
  ];
  const anyWinner = rows.some((r) => r.winner !== undefined);
  const related = relatedComparisons(list, comparison);

  const article = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: t("title", names),
    inLanguage: locale,
    mainEntityOfPage: localeUrl(comparison.path, locale, origin),
    ...(comparison.updatedAt ? { dateModified: comparison.updatedAt } : {}),
    author: {
      "@type": person ? "Person" : "Organization",
      name: author,
      ...(authorUrl ? { url: authorUrl } : {}),
      ...(authorRole ? { jobTitle: authorRole.text } : {}),
    },
    publisher: { "@type": "Organization", name: site.name, url: origin },
    about: [a, b].map((p) => ({
      "@type": "Product",
      name: p.detail.title,
      url: localeUrl(p.detail.path, locale, origin),
    })),
  };

  const badge = (i: 0 | 1) => {
    const which = badgeOf(i);
    if (!which) return null;
    return (
      <span
        data-testid={which === "best_value" ? "best-value" : "best-performance"}
        className={cx(
          "self-start rounded-full px-2.5 py-1 text-caption font-semibold",
          which === "best_value"
            ? "bg-status-success-soft text-status-success-text"
            : "bg-brand-accent-soft text-brand-accent-text",
        )}
      >
        {which === "best_value" ? t("bestValue") : t("bestPerformance")}
      </span>
    );
  };

  // F-49: photo left of the text from desktop up; T49 (tablets) and M29 (phones): photo above.
  // Phones (M29) show photo, badge, name and price only.
  const productCard = (p: Loaded, i: 0 | 1) => {
    const bestFor = bestForOf(p, i);
    return (
      <article
        key={p.detail.id}
        className="flex flex-col gap-3 rounded-card border border-line-default bg-surface-card p-6 max-md:rounded-card-phone max-md:p-3 lg:flex-row lg:items-center lg:gap-5"
      >
        <span className="block aspect-101/85 w-full shrink-0 lg:w-40">
          {p.detail.images[0] ? (
            <Image
              src={p.detail.images[0]}
              alt=""
              width={320}
              height={270}
              sizes="(min-width: 64rem) 160px, 45vw"
              unoptimized={p.detail.images[0].endsWith(".svg")}
              className="size-full object-contain"
            />
          ) : (
            <NoPhoto label={tProduct("noPhoto")} />
          )}
        </span>
        <div className="flex min-w-0 flex-col gap-2">
          {badge(i)}
          <h2 className="text-body font-semibold text-fg-primary md:text-h3">
            <a
              href={href(p.detail.path, locale)}
              className={cx("rounded-xs hover:underline", focus)}
            >
              {p.detail.title}
            </a>
          </h2>
          <p className="text-h3 font-bold text-brand-accent-text tabular-nums">{priceText(p)}</p>
          {bestFor ? (
            <p
              data-testid="best-for"
              lang={bestFor.lang}
              className="text-caption text-fg-secondary max-md:hidden"
            >
              {bestFor.text}
            </p>
          ) : null}
          {p.card.stock && stockText(p) ? (
            <span className="max-md:hidden">
              <StockBadge state={p.card.stock as StockState}>{stockText(p)}</StockBadge>
            </span>
          ) : null}
          {p.card.price !== null && p.card.stock !== "out_of_stock" && !p.card.hasOptions ? (
            <div className="w-fit max-md:hidden">
              <CardAdd
                productId={p.card.id}
                variantId={p.card.variantId}
                quantity={p.card.minQuantity}
                label={tProduct("addToCart")}
                shortLabel={tProduct("add")}
                ariaLabel={tProduct("addToCartFor", { title: p.detail.title })}
                errorLabel={tProduct("addError")}
                stockLabel={tCart("stock")}
                addedLabel={tCart("added")}
              />
            </div>
          ) : (
            <ButtonLink
              href={href(p.detail.path, locale)}
              variant="secondary"
              className="w-fit max-md:hidden"
            >
              {t("viewProduct")}
            </ButtonLink>
          )}
        </div>
      </article>
    );
  };

  const winnerNote = (row: Row) => (
    <span className="sr-only"> ({row.price ? t("lower") : t("better")})</span>
  );
  const notStated = (
    <span className="text-fg-muted">
      <span aria-hidden>—</span>
      <span className="sr-only">{t("notStated")}</span>
    </span>
  );
  const cell = "border-b border-line-default px-5 py-3 text-body align-top";

  return (
    <main id="main" className="mx-auto flex max-w-page flex-col gap-6 px-gutter pt-5 pb-20">
      {jsonLd(breadcrumbListJsonLd(crumbs, locale, origin))}
      {jsonLd(article)}
      <Breadcrumb
        // Phones and tablets: one line of the parent pages, as the category page (issue 1640).
        compact="lg"
        label={tCategory("breadcrumb")}
        items={crumbs.map((c, i) =>
          i < crumbs.length - 1 ? { label: c.name, href: href(c.path, locale) } : { label: c.name },
        )}
      />
      <header className="flex max-w-3xl flex-col gap-2">
        <h1 className="text-h4 font-bold text-fg-primary md:text-h1">{t("title", names)}</h1>
        <p data-testid="byline" className="text-caption text-fg-secondary">
          {authorUrl ? (
            <a href={authorUrl} rel="author noopener" className={cx("rounded-xs underline", focus)}>
              {t("by", { author })}
            </a>
          ) : (
            t("by", { author })
          )}
          {updated ? <> · {t("updated", { date: updated })}</> : null}
          <span data-testid="read-time"> · {t("readTime", { minutes: String(minutes) })}</span>
          <span className="max-md:hidden"> · {t("pricesChecked")}</span>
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
        <div className="flex flex-col gap-0.5 max-md:sr-only">
          <h2 id="specs" className="text-h2 text-fg-primary">
            {t("specs")}
          </h2>
          {anyWinner ? <p className="text-caption text-fg-secondary">{t("winnerNote")}</p> : null}
        </div>
        {/* Tablets and desktop (F-49, T49): a table. */}
        <div className="overflow-hidden rounded-card border border-line-default bg-surface-card max-md:hidden">
          <table data-testid="vs-table" className="w-full table-fixed border-collapse">
            <thead>
              <tr>
                {/* F-49: the first header cell is blank (named for screen readers). */}
                <th scope="col" className={cx(cell, "w-1/4 text-start")}>
                  <span className="sr-only">{t("spec")}</span>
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
                          {row.winner === i ? winnerNote(row) : null}
                        </span>
                      ) : (
                        notStated
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {/* Phones (M29): one card per spec, the label above both values, winners as green pills. */}
        <dl
          data-testid="vs-rows"
          className="flex flex-col overflow-hidden rounded-card-phone border border-line-default bg-surface-card md:hidden"
        >
          {rows.map((row) => (
            <div
              key={row.label}
              className="flex flex-col gap-1.5 border-b border-line-default px-3 py-2.5 last:border-b-0"
            >
              <dt className="text-caption text-fg-secondary">{row.label}</dt>
              <dd className="grid grid-cols-2 gap-2">
                {row.values.map((value, i) => (
                  <span
                    key={i}
                    data-winner={row.winner === i || undefined}
                    className={cx(
                      "inline-flex min-w-0 items-center gap-1 rounded-md px-2 py-1 text-body text-fg-primary",
                      row.winner === i &&
                        "bg-status-success-soft font-semibold text-status-success-text",
                    )}
                  >
                    <span className="sr-only">{i === 0 ? names.a : names.b}: </span>
                    {value ? (
                      <>
                        {row.winner === i ? <IconCheck size={14} className="shrink-0" /> : null}
                        <span className="min-w-0 break-words">{value}</span>
                        {row.winner === i ? winnerNote(row) : null}
                      </>
                    ) : (
                      notStated
                    )}
                  </span>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      {[a, b].some((p, i) => {
        const pc = prosOf(p, i as 0 | 1);
        return pc.pros.items.length || pc.cons.items.length;
      }) ? (
        <div className="grid grid-cols-2 gap-6 max-md:grid-cols-1 max-md:gap-3">
          {[a, b].map((p, i) => {
            const pc = prosOf(p, i as 0 | 1);
            return pc.pros.items.length || pc.cons.items.length ? (
              <section
                key={p.detail.id}
                data-testid="pros-cons"
                className="flex flex-col gap-3 rounded-card border border-line-default bg-surface-card p-6 max-md:rounded-card-phone max-md:p-4"
              >
                <h2 className="text-h3 text-fg-primary">
                  {t("prosCons", { product: p.detail.title })}
                </h2>
                <ul className="flex flex-col gap-1.5 text-body">
                  {pc.pros.items.map((x) => (
                    <li
                      key={`p-${x}`}
                      lang={pc.pros.lang}
                      className="flex gap-2 text-status-success-text"
                    >
                      <IconPlus size={14} className="mt-1 shrink-0" />
                      <span className="sr-only">{t("pro")}: </span>
                      {x}
                    </li>
                  ))}
                  {pc.cons.items.map((x) => (
                    <li
                      key={`c-${x}`}
                      lang={pc.cons.lang}
                      className="flex gap-2 text-status-danger-text"
                    >
                      <IconMinus size={14} className="mt-1 shrink-0" />
                      <span className="sr-only">{t("con")}: </span>
                      {x}
                    </li>
                  ))}
                </ul>
              </section>
            ) : (
              <div key={p.detail.id} className="max-md:hidden" />
            );
          })}
        </div>
      ) : null}

      {ourVerdict ? (
        <section
          aria-labelledby="our-verdict"
          data-testid="our-verdict"
          className="flex flex-col gap-2 rounded-card border border-line-default bg-surface-card p-7 max-md:rounded-card-phone max-md:p-4"
        >
          <h2 id="our-verdict" className="text-h2 text-fg-primary max-md:text-h3">
            {t("ourVerdict")}
          </h2>
          <p lang={ourVerdict.lang} className="text-body text-fg-secondary">
            {ourVerdict.text}
          </p>
        </section>
      ) : null}

      <section
        aria-label={t("writtenBy")}
        className="flex items-center gap-4 rounded-card border border-line-default bg-surface-card p-5 max-md:rounded-card-phone"
      >
        <span
          aria-hidden
          className="flex size-12 shrink-0 items-center justify-center rounded-full bg-brand-primary text-body font-semibold text-brand-on-primary"
        >
          {[...author.trim()][0]?.toUpperCase()}
        </span>
        <p className="flex flex-1 flex-col">
          {authorRole ? (
            <span data-testid="author-role" className="text-body font-semibold text-fg-primary">
              {author} · <span lang={authorRole.lang}>{authorRole.text}</span>
            </span>
          ) : (
            <>
              <span className="text-caption text-fg-secondary">{t("writtenBy")}</span>
              <span className="text-body font-semibold text-fg-primary">{author}</span>
            </>
          )}
          {authorBio ? (
            <span lang={authorBio.lang} className="text-caption text-fg-secondary">
              {authorBio.text}
            </span>
          ) : null}
        </p>
        {authorUrl ? (
          <a
            href={authorUrl}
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
