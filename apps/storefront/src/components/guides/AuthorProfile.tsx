import { Breadcrumb, formatDate, formatNumber } from "@technova/ui";
import Image from "next/image";
import type { Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { href } from "../../lib/catalog/categories.ts";
import { personJsonLd, type AuthorView } from "../../lib/cms/author.ts";
import type { GuideCard } from "../../lib/cms/present.ts";
import type { GuideType } from "../../lib/cms/types.ts";
import { breadcrumbListJsonLd } from "../../lib/structured-data.ts";
import { site, siteUrl } from "../../lib/site.ts";
import { GuideImage } from "./GuideImage.tsx";

// Author profile (F-52, issue 525). One h1, the name. The shop header and footer
// stay the existing shell. Years of experience is not a stored field.

const CARD_SIZES = "(min-width: 1024px) 280px, (min-width: 640px) 50vw, 100vw";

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

export async function AuthorProfile({
  locale,
  view,
}: {
  locale: Locale;
  view: Extract<AuthorView, { kind: "profile" }>;
}) {
  const t = await getTranslations("guides");
  const tCommon = await getTranslations("common");
  const tCategory = await getTranslations("category");
  const labels = typeLabels(t);
  const origin = siteUrl();
  const sameAs = [view.social.linkedin, view.social.youtube, view.social.x].filter(
    (url): url is string => url !== null,
  );
  const crumbs = [
    { name: tCommon("home"), path: "/" },
    { name: t("blog"), path: "/guides" },
    { name: view.author.name, path: view.path },
  ];
  return (
    <main id="main" className="mx-auto flex max-w-page flex-col gap-8 px-gutter py-5 md:py-8">
      {jsonLd(breadcrumbListJsonLd(crumbs, locale, origin))}
      {jsonLd(
        personJsonLd({
          name: view.author.name,
          path: view.path,
          locale: locale === "bn" ? "bn" : "en",
          origin,
          jobTitle: view.role,
          image: view.author.photo,
          sameAs,
          worksFor: site.name,
        }),
      )}
      <Breadcrumb
        label={tCategory("breadcrumb")}
        items={[
          { label: tCommon("home"), href: href("/", locale) },
          { label: t("blog"), href: href("/guides", locale) },
          { label: t("authors") },
          { label: view.author.name },
        ]}
      />
      <header className="flex flex-col items-center gap-4 rounded-card bg-surface-card px-5 py-8 text-center">
        <span className="relative flex size-24 items-center justify-center overflow-hidden rounded-full bg-brand-primary text-h3 text-brand-on-primary">
          {view.author.photo ? (
            <Image
              src={view.author.photo.url}
              alt={view.author.photo.alt[locale === "bn" ? "bn" : "en"]}
              fill
              sizes="96px"
              className="object-cover"
            />
          ) : (
            initials(view.author.name)
          )}
        </span>
        <div className="flex flex-col gap-1">
          <h1 className="text-h1 text-fg-primary">{view.author.name}</h1>
          {view.role ? (
            <p className="text-body text-brand-primary-text">
              {t("roleAt", { role: view.role, store: site.name })}
            </p>
          ) : null}
        </div>
        {view.bio ? <p className="max-w-2xl text-body text-fg-secondary">{view.bio}</p> : null}
        {view.expertise.length > 0 ? (
          <ul className="flex flex-wrap justify-center gap-2">
            {view.expertise.map((tag) => (
              <li
                key={tag}
                className="rounded-full bg-brand-primary-soft px-2.5 py-1 text-caption text-brand-primary-text"
              >
                {tag}
              </li>
            ))}
          </ul>
        ) : null}
        <dl className="flex flex-wrap justify-center gap-8">
          <Stat value={formatNumber(view.posts.length)} label={t("articles")} />
          <Stat value={formatNumber(view.author.productsTested)} label={t("productsTested")} />
          <Stat value={formatNumber(view.author.questionsAnswered)} label={t("customerAnswers")} />
        </dl>
        <SocialRow
          links={[
            [t("linkedin"), view.social.linkedin],
            [t("youtube"), view.social.youtube],
            [t("socialX"), view.social.x],
          ]}
        />
      </header>
      <section className="flex flex-col gap-4" aria-labelledby="author-posts">
        <h2 id="author-posts" className="text-h2 text-fg-primary">
          {t("latestBy", { name: view.author.name })}
        </h2>
        {view.posts.length > 0 ? (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {view.posts.map((card) => (
              <li key={card.slug}>
                <PostCard
                  locale={locale}
                  card={card}
                  typeLabel={labels[card.type]}
                  read={t("readMore")}
                />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-body text-fg-secondary">{t("emptyText")}</p>
        )}
      </section>
      {view.howWeReview ? (
        <section
          className="rounded-card border border-line-default bg-surface-card p-5"
          aria-labelledby="author-review"
        >
          <h2 id="author-review" className="text-h3 text-fg-primary">
            {t("howWeReview")}
          </h2>
          <p className="mt-2 text-body text-fg-secondary">{view.howWeReview}</p>
        </section>
      ) : null}
    </main>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div>
      <dd className="text-h3 text-fg-primary">{value}</dd>
      <dt className="text-caption text-fg-muted">{label}</dt>
    </div>
  );
}

function SocialRow({ links }: { links: readonly (readonly [string, string | null])[] }) {
  const shown = links.filter((entry): entry is [string, string] => entry[1] !== null);
  if (shown.length === 0) return null;
  return (
    <ul className="flex flex-wrap justify-center gap-4">
      {shown.map(([label, url]) => (
        <li key={label}>
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-caption font-semibold text-brand-primary-text underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          >
            {label}
          </a>
        </li>
      ))}
    </ul>
  );
}

function PostCard({
  locale,
  card,
  typeLabel,
  read,
}: {
  locale: Locale;
  card: GuideCard;
  typeLabel: string;
  read: string;
}) {
  return (
    <article className="flex h-full flex-col gap-3 rounded-card border border-line-default bg-surface-card p-3">
      <a
        href={href(card.path, locale)}
        className="rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        <GuideImage image={card.image} sizes={CARD_SIZES} />
      </a>
      <p className="self-start rounded-full bg-brand-primary-soft px-2.5 py-1 text-caption font-semibold text-brand-primary-text">
        {typeLabel}
      </p>
      <h3 className="text-h4 text-fg-primary">
        <a
          href={href(card.path, locale)}
          className="rounded-xs hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          {card.title}
        </a>
      </h3>
      <p className="mt-auto text-caption text-fg-muted">
        {formatDate(card.updatedAt, locale)}
        <span> · </span>
        <a
          href={href(card.path, locale)}
          className="font-semibold text-brand-primary-text hover:underline"
        >
          {read}
        </a>
      </p>
    </article>
  );
}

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
