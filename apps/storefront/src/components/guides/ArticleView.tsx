import { Breadcrumb, ButtonLink, formatDate, formatNumber, formatPrice } from "@technova/ui";
import Image from "next/image";
import type { Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { href } from "../../lib/catalog/categories.ts";
import { toCardProduct, type CardProduct } from "../../lib/catalog/products.ts";
import {
  articleJsonLd,
  shareUrls,
  type ArticleHeading,
  type ArticleModel,
} from "../../lib/cms/article.ts";
import type { ArticleView as ArticleState } from "../../lib/cms/article.ts";
import { authorPath } from "../../lib/cms/paths.ts";
import type { GuideType } from "../../lib/cms/types.ts";
import { getCardProductsByHandles } from "../../lib/data/products.ts";
import { builderOn } from "../../lib/builder/server.ts";
import { routes } from "../../lib/routes.ts";
import { breadcrumbListJsonLd, faqPageJsonLd } from "../../lib/structured-data.ts";
import { site, siteUrl } from "../../lib/site.ts";
import { CopyLink } from "./CopyLink.tsx";
import { GuideImage } from "./GuideImage.tsx";
import { GuideRichText } from "./GuideRichText.tsx";
import { NoPhoto } from "../product/NoPhoto.tsx";

// Article (F-39, issue 522). One h1. The sidebar is the TOC, the named products,
// and the quick quote when the package builder is on. Inline buy-now blocks stay phase 2.

const COVER_SIZES = "(min-width: 1024px) 720px, 100vw";

function jsonLd(data: unknown) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}

function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] ?? "")
    .join("");
}

async function relatedCards(handles: readonly string[]): Promise<CardProduct[]> {
  if (handles.length === 0) return [];
  try {
    return (await getCardProductsByHandles(handles)).map(toCardProduct);
  } catch {
    return [];
  }
}

async function quoteOn(): Promise<boolean> {
  try {
    return await builderOn();
  } catch {
    return false;
  }
}

export async function ArticleView({
  locale,
  view,
}: {
  locale: Locale;
  view: Extract<ArticleState, { kind: "article" | "untranslated" }>;
}) {
  const t = await getTranslations("guides");
  const tCommon = await getTranslations("common");
  const tCategory = await getTranslations("category");
  const tProduct = await getTranslations("product");
  if (view.kind === "untranslated") {
    return (
      <main id="main" className="mx-auto flex max-w-page flex-col gap-4 px-gutter py-8">
        <h1 className="text-h1 text-fg-primary">{t("notTranslatedTitle")}</h1>
        <p className="text-body text-fg-secondary">{t("notTranslatedText")}</p>
        {view.otherLocale ? (
          <ButtonLink
            href={href(view.path, view.otherLocale)}
            variant="primary"
            className="self-start"
          >
            {t("readOther")}
          </ButtonLink>
        ) : null}
      </main>
    );
  }
  return (
    <ArticleBody
      locale={locale}
      view={view}
      labels={{
        home: tCommon("home"),
        blog: t("blog"),
        breadcrumb: tCategory("breadcrumb"),
        type: typeLabel(t, view.post.type),
        byline: view.card.authorName ? t("byline", { name: view.card.authorName }) : "",
        updated: t("updated", { date: formatDate(view.card.updatedAt, locale) }),
        minutes: t("minutes", { n: formatNumber(view.card.minutes) }),
        quickPicks: t("quickPicks"),
        onThisPage: t("onThisPage"),
        products: t("productsInArticle"),
        share: t("share"),
        facebook: t("shareFacebook"),
        whatsapp: t("shareWhatsApp"),
        copy: t("copyLink"),
        copied: t("copied"),
        quoteTitle: t("quickQuoteTitle"),
        quoteText: t("quickQuoteText"),
        quoteAction: t("openQuickQuote"),
        faq: t("faqTitle"),
        callForPrice: tProduct("callForPrice"),
        role: view.author ? view.author.role[locale].trim() : "",
      }}
      products={await relatedCards(view.post.relatedHandles)}
      quote={await quoteOn()}
    />
  );
}

function typeLabel(
  t: Awaited<ReturnType<typeof getTranslations<"guides">>>,
  type: GuideType,
): string {
  const labels: Record<GuideType, string> = {
    "buying-guide": t("typeBuyingGuide"),
    comparison: t("typeComparison"),
    review: t("typeReview"),
    "how-to": t("typeHowTo"),
    "tech-news": t("typeTechNews"),
    deals: t("typeDeals"),
    methodology: t("typeMethodology"),
  };
  return labels[type];
}

function ArticleBody({
  locale,
  view,
  labels,
  products,
  quote,
}: {
  locale: Locale;
  view: ArticleModel & { path: string };
  labels: Record<string, string>;
  products: readonly CardProduct[];
  quote: boolean;
}) {
  const origin = siteUrl();
  const pageUrl = `${origin}${href(view.path, locale)}`;
  const share = shareUrls(pageUrl, view.card.title);
  const crumbs = [
    { name: labels.home ?? "", path: "/" },
    { name: labels.blog ?? "", path: "/guides" },
    { name: view.card.title, path: view.path },
  ];
  const image = view.post.shareImage[locale === "bn" ? "bn" : "en"] ?? view.post.cover;
  const data = [
    breadcrumbListJsonLd(crumbs, locale, origin),
    articleJsonLd({
      headline: view.card.title,
      description: view.card.excerpt,
      path: view.path,
      locale: locale === "bn" ? "bn" : "en",
      origin,
      publishedAt: view.post.publishedAt,
      updatedAt: view.post.updatedAt,
      authorName: view.card.authorName,
      authorSlug: view.card.authorSlug,
      image: image?.url ?? null,
      publisher: site.name,
    }),
    ...(view.faqs.length > 0
      ? [
          faqPageJsonLd(
            view.faqs.map((faq) => ({ question: faq.question, answerHtml: faq.answer })),
          ),
        ]
      : []),
  ];
  return (
    <main id="main" className="mx-auto flex max-w-page flex-col gap-6 px-gutter py-5 md:py-8">
      {data.map((block, index) => (
        <span key={index}>{jsonLd(block)}</span>
      ))}
      <Breadcrumb
        label={labels.breadcrumb ?? ""}
        items={[
          { label: labels.home ?? "", href: href("/", locale) },
          { label: labels.blog ?? "", href: href("/guides", locale) },
          { label: view.card.title },
        ]}
      />
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <article lang={locale} className="flex min-w-0 flex-col gap-5">
          <p className="self-start rounded-full bg-brand-primary-soft px-2.5 py-1 text-caption font-semibold text-brand-primary-text">
            {labels.type}
            <span className="lg:hidden"> · {labels.minutes}</span>
          </p>
          <h1 className="text-h1 text-fg-primary">{view.card.title}</h1>
          <AuthorLine locale={locale} view={view} labels={labels} />
          <GuideImage image={view.card.image} sizes={COVER_SIZES} />
          {view.card.excerpt ? (
            <div className="rounded-card bg-brand-primary-soft p-4">
              <p className="text-caption font-semibold text-brand-primary-text">
                {labels.quickPicks}
              </p>
              <p className="mt-1 text-body text-fg-primary">{view.card.excerpt}</p>
            </div>
          ) : null}
          <TocNav labels={labels} headings={view.headings} className="lg:hidden" />
          <GuideRichText body={view.post.body[locale === "bn" ? "bn" : "en"]} />
          <ShareRow labels={labels} pageUrl={pageUrl} share={share} />
          <ProductRail locale={locale} labels={labels} products={products} className="lg:hidden" />
          {view.faqs.length > 0 ? (
            <section className="flex flex-col gap-3" aria-labelledby="article-faq">
              <h2 id="article-faq" className="text-h3 text-fg-primary">
                {labels.faq}
              </h2>
              {view.faqs.map((faq) => (
                <details
                  key={faq.question}
                  className="rounded-card border border-line-default bg-surface-card px-4 py-3"
                >
                  <summary className="cursor-pointer text-body font-semibold text-fg-primary">
                    {faq.question}
                  </summary>
                  <p className="pt-2 text-body text-fg-secondary">{faq.answer}</p>
                </details>
              ))}
            </section>
          ) : null}
        </article>
        <aside className="flex flex-col gap-4 lg:sticky lg:top-24">
          <TocNav labels={labels} headings={view.headings} className="hidden lg:block" />
          <ProductRail
            locale={locale}
            labels={labels}
            products={products}
            className="hidden lg:block"
          />
          {quote ? (
            <section className="rounded-card bg-brand-primary p-4 text-brand-on-primary">
              <h2 className="text-h4">{labels.quoteTitle}</h2>
              <p className="mt-1 text-caption">{labels.quoteText}</p>
              <ButtonLink href={href(routes.builder, locale)} variant="secondary" className="mt-3">
                {labels.quoteAction}
              </ButtonLink>
            </section>
          ) : null}
        </aside>
      </div>
    </main>
  );
}

function TocNav({
  labels,
  headings,
  className,
}: {
  labels: Record<string, string>;
  headings: readonly ArticleHeading[];
  className: string;
}) {
  if (headings.length === 0) return null;
  return (
    <nav
      aria-label={labels.onThisPage}
      className={`rounded-card border border-line-default bg-surface-card p-4 ${className}`}
    >
      <p className="text-caption font-semibold text-fg-primary">{labels.onThisPage}</p>
      <ol className="mt-2 flex flex-col gap-2">
        {headings.map((heading) => (
          <li key={heading.id} className={heading.level === 3 ? "ps-3" : undefined}>
            <a
              href={`#${heading.id}`}
              className="text-caption text-fg-secondary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              {heading.text}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}

function ProductRail({
  locale,
  labels,
  products,
  className,
}: {
  locale: Locale;
  labels: Record<string, string>;
  products: readonly CardProduct[];
  className: string;
}) {
  if (products.length === 0) return null;
  return (
    <section
      aria-label={labels.products}
      className={`rounded-card border border-line-default bg-surface-card p-4 ${className}`}
    >
      <h2 className="text-caption font-semibold text-fg-primary">{labels.products}</h2>
      <ul className="mt-3 flex flex-col gap-3">
        {products.map((product) => (
          <li key={product.path}>
            <a
              href={href(product.path, locale)}
              className="flex items-center gap-3 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              <span className="relative block size-14 shrink-0 overflow-hidden rounded-lg bg-surface-page">
                {product.image ? (
                  <Image src={product.image} alt="" fill sizes="56px" className="object-cover" />
                ) : (
                  <NoPhoto />
                )}
              </span>
              <span className="min-w-0">
                <span className="block truncate text-body text-fg-primary">{product.title}</span>
                <span className="block text-caption text-fg-secondary">
                  {product.price === null ? labels.callForPrice : formatPrice(product.price)}
                </span>
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

function AuthorLine({
  locale,
  view,
  labels,
}: {
  locale: Locale;
  view: ArticleModel;
  labels: Record<string, string>;
}) {
  const name = view.card.authorName;
  if (!name && !labels.updated) return null;
  const photo = view.author?.photo ?? null;
  const authorHref = view.card.authorSlug ? href(authorPath(view.card.authorSlug), locale) : null;
  return (
    <p className="flex flex-wrap items-center gap-3 text-caption text-fg-secondary">
      {name ? (
        <span className="inline-flex items-center gap-2">
          <span className="relative flex size-10 items-center justify-center overflow-hidden rounded-full bg-brand-primary-soft text-caption font-semibold text-brand-primary-text">
            {photo ? (
              <Image src={photo.url} alt="" fill sizes="40px" className="object-cover" />
            ) : (
              initials(name)
            )}
          </span>
          {authorHref ? (
            <a
              href={authorHref}
              className="font-semibold text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              {labels.byline}
            </a>
          ) : (
            <span className="font-semibold text-fg-primary">{labels.byline}</span>
          )}
          {labels.role ? <span>{labels.role}</span> : null}
        </span>
      ) : null}
      <span>
        {labels.updated}
        <span className="hidden text-fg-muted lg:inline"> · {labels.minutes}</span>
      </span>
    </p>
  );
}

function ShareRow({
  labels,
  pageUrl,
  share,
}: {
  labels: Record<string, string>;
  pageUrl: string;
  share: { facebook: string; whatsapp: string };
}) {
  const chip =
    "rounded-full border border-line-default bg-surface-card px-3 py-1 text-caption text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-caption text-fg-muted">{labels.share}</span>
      <a className={chip} href={share.facebook} target="_blank" rel="noopener noreferrer">
        {labels.facebook}
      </a>
      <a className={chip} href={share.whatsapp} target="_blank" rel="noopener noreferrer">
        {labels.whatsapp}
      </a>
      <CopyLink url={pageUrl} label={labels.copy ?? ""} copied={labels.copied ?? ""} />
    </div>
  );
}
