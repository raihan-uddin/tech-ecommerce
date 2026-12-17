import { Breadcrumb, ButtonLink, formatDate, formatNumber } from "@technova/ui";
import type { Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { href } from "../../lib/catalog/categories.ts";
import type { GuideCard, GuideChip, GuidesListView } from "../../lib/cms/present.ts";
import type { GuidesView } from "../../lib/cms/present.ts";
import type { GuideType } from "../../lib/cms/types.ts";
import { breadcrumbListJsonLd } from "../../lib/structured-data.ts";
import { siteUrl } from "../../lib/site.ts";
import { GuideImage } from "./GuideImage.tsx";

// Blog and buying-guides listing (F-38, issue 519). Figma's largest text is the
// featured title; the page still has one H1, the section title. The email digest
// on that frame is issue 484 and is not rendered here.

const HERO_SIZES = "(min-width: 1024px) 560px, 100vw";
const CARD_SIZES = "(min-width: 1024px) 360px, (min-width: 768px) 50vw, 100vw";

function typeLabels(
  t: Awaited<ReturnType<typeof getTranslations<"guides">>>,
): Record<GuideType, string> {
  return {
    "buying-guide": t("typeBuyingGuide"),
    comparison: t("typeComparison"),
    review: t("typeReview"),
    "how-to": t("typeHowTo"),
    "tech-news": t("typeTechNews"),
    deals: t("typeDeals"),
    methodology: t("typeMethodology"),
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

export async function GuidesListing({
  locale,
  view,
}: {
  locale: Locale;
  view: Extract<GuidesView, { kind: "list" | "empty" }>;
}) {
  const [t, tCommon, tCategory] = await Promise.all([
    getTranslations({ locale, namespace: "guides" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "category" }),
  ]);
  const labels = typeLabels(t);
  const current =
    view.kind === "list" && view.filter !== "all" ? labels[view.filter] : t("allArticles");
  const crumbs = [
    { name: tCommon("home"), path: "/" },
    { name: t("blog"), path: "/guides" },
    { name: current, path: view.path },
  ];
  return (
    <main
      id="main"
      className="mx-auto flex max-w-page flex-col gap-6 px-gutter py-5 md:gap-8 md:py-8"
    >
      {jsonLd(breadcrumbListJsonLd(crumbs, locale, siteUrl()))}
      <Breadcrumb
        label={tCategory("breadcrumb")}
        items={[
          { label: tCommon("home"), href: href("/", locale) },
          { label: t("blog"), href: href("/guides", locale) },
          { label: current },
        ]}
      />
      <header className="flex flex-col gap-4">
        <h1 className="text-h1 text-fg-primary">{t("title")}</h1>
        <ChipRow
          chips={view.chips}
          locale={locale}
          labels={labels}
          allLabel={t("all")}
          typesLabel={t("types")}
        />
      </header>
      {view.kind === "empty" ? (
        <div className="flex flex-col gap-2 py-8">
          <h2 className="text-h3 text-fg-primary">{t("emptyTitle")}</h2>
          <p className="text-body text-fg-secondary">{t("emptyText")}</p>
        </div>
      ) : (
        <ListingBody locale={locale} view={view} labels={labels} t={t} />
      )}
    </main>
  );
}

function ChipRow({
  chips,
  locale,
  labels,
  allLabel,
  typesLabel,
}: {
  chips: GuideChip[];
  locale: Locale;
  labels: Record<GuideType, string>;
  allLabel: string;
  typesLabel: string;
}) {
  return (
    <nav aria-label={typesLabel}>
      <ul className="flex gap-2 overflow-x-auto pb-1">
        {chips.map((chip) => {
          const label = chip.type === "all" ? allLabel : labels[chip.type];
          return (
            <li key={chip.type} className="shrink-0">
              <a
                href={href(chip.path, locale)}
                aria-current={chip.current ? "page" : undefined}
                className={
                  chip.current
                    ? "inline-flex min-h-11 items-center gap-2 rounded-full bg-brand-primary px-4 text-caption font-semibold text-brand-on-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                    : "inline-flex min-h-11 items-center gap-2 rounded-full border border-line-default bg-surface-card px-4 text-caption font-semibold text-fg-secondary hover:text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                }
              >
                {label}
                {chip.count !== null ? (
                  <span className="tabular-nums">{formatNumber(chip.count)}</span>
                ) : null}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

async function ListingBody({
  locale,
  view,
  labels,
  t,
}: {
  locale: Locale;
  view: GuidesListView;
  labels: Record<GuideType, string>;
  t: Awaited<ReturnType<typeof getTranslations<"guides">>>;
}) {
  return (
    <>
      {view.featured ? (
        <Featured
          locale={locale}
          card={view.featured}
          typeLabel={labels[view.featured.type]}
          t={t}
        />
      ) : null}
      {view.cards.length > 0 ? (
        <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {view.cards.map((card) => (
            <li key={card.slug}>
              <Card locale={locale} card={card} typeLabel={labels[card.type]} t={t} />
            </li>
          ))}
        </ul>
      ) : null}
      {view.previousPath || view.nextPath ? (
        <nav
          aria-label={t("paginationLabel")}
          className="flex flex-wrap items-center justify-between gap-3"
        >
          {view.previousPath ? (
            <ButtonLink href={href(view.previousPath, locale)} variant="secondary">
              {t("previous")}
            </ButtonLink>
          ) : (
            <span />
          )}
          <p className="text-caption text-fg-secondary">
            {t("pagination", { page: formatNumber(view.page), pages: formatNumber(view.pages) })}
          </p>
          {view.nextPath ? (
            <ButtonLink href={href(view.nextPath, locale)} variant="primary">
              {t("loadMore")}
            </ButtonLink>
          ) : null}
        </nav>
      ) : null}
    </>
  );
}

function Featured({
  locale,
  card,
  typeLabel,
  t,
}: {
  locale: Locale;
  card: GuideCard;
  typeLabel: string;
  t: Awaited<ReturnType<typeof getTranslations<"guides">>>;
}) {
  return (
    <article className="grid items-center gap-5 rounded-card border border-line-default bg-surface-card p-4 md:p-6 lg:grid-cols-2">
      <GuideImage image={card.image} sizes={HERO_SIZES} />
      <div className="flex flex-col gap-3">
        <p className="text-caption font-semibold tracking-wide text-brand-primary-text uppercase">
          {t("featured")}
          <span className="text-fg-muted"> · </span>
          {typeLabel}
        </p>
        <h2 className="text-h2 text-fg-primary">
          <a
            href={href(card.path, locale)}
            className="rounded-xs hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          >
            {card.title}
          </a>
        </h2>
        {card.excerpt ? <p className="text-body text-fg-secondary">{card.excerpt}</p> : null}
        <Byline locale={locale} card={card} t={t} />
        <ButtonLink href={href(card.path, locale)} variant="primary" className="self-start">
          {t("readArticle")}
        </ButtonLink>
      </div>
    </article>
  );
}

function Card({
  locale,
  card,
  typeLabel,
  t,
}: {
  locale: Locale;
  card: GuideCard;
  typeLabel: string;
  t: Awaited<ReturnType<typeof getTranslations<"guides">>>;
}) {
  return (
    <article className="flex h-full flex-col gap-3">
      <a
        href={href(card.path, locale)}
        className="rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        <GuideImage image={card.image} sizes={CARD_SIZES} />
      </a>
      <p className="flex flex-wrap items-center gap-2 text-caption text-fg-secondary">
        <span className="rounded-full bg-brand-primary-soft px-2.5 py-1 font-semibold text-brand-primary-text">
          {typeLabel}
        </span>
        {card.minutes > 0 ? <span>{t("minutes", { n: formatNumber(card.minutes) })}</span> : null}
      </p>
      <h2 className="text-h4 text-fg-primary">
        <a
          href={href(card.path, locale)}
          className="rounded-xs hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          {card.title}
        </a>
      </h2>
      <a
        href={href(card.path, locale)}
        className="mt-auto text-caption font-semibold text-brand-primary-text hover:underline"
      >
        {t("readMore")}
      </a>
    </article>
  );
}

function Byline({
  locale,
  card,
  t,
}: {
  locale: Locale;
  card: GuideCard;
  t: Awaited<ReturnType<typeof getTranslations<"guides">>>;
}) {
  return (
    <p className="text-caption text-fg-secondary">
      {card.authorName ? <span>{t("byline", { name: card.authorName })}</span> : null}
      {card.authorName ? <span className="text-fg-muted"> · </span> : null}
      <span>{t("updated", { date: formatDate(card.updatedAt, locale) })}</span>
      {card.minutes > 0 ? (
        <>
          <span className="text-fg-muted"> · </span>
          <span>{t("minutes", { n: formatNumber(card.minutes) })}</span>
        </>
      ) : null}
    </p>
  );
}
