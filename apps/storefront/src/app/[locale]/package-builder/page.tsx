import { Badge, Breadcrumb, ButtonLink, cx, formatNumber, formatPrice } from "@technova/ui";
import { IconCamera, IconCheck, IconPackage, IconPhone, IconShield } from "@technova/ui/icons";
import type { Metadata } from "next";
import { NextIntlClientProvider, type Locale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { AddPackage } from "../../../components/builder/AddPackage.tsx";
import { localePath, localeUrl } from "../../../i18n/alternates.ts";
import { routing } from "../../../i18n/routing.ts";
import { builderPaths, requireBuilder } from "../../../lib/builder/page.ts";
import { LeadRequest } from "../../../components/builder/LeadRequest.tsx";
import { READY_PACKAGES, surveyLabelKey, surveyOffered } from "../../../lib/builder/packages.ts";
import { readyPackagesPriced } from "../../../lib/builder/server.ts";
import { encodeState } from "../../../lib/builder/state.ts";
import { socialMetadata } from "../../../lib/seo-metadata.ts";
import { site, siteUrl } from "../../../lib/site.ts";
import { breadcrumbListJsonLd } from "../../../lib/structured-data.ts";
import { siteAlternates } from "../../../lib/bangla-site.ts";

// Package builder hub /package-builder (issue 575; P-01 224:6774): what the builder does, the CCTV
// builder (the only one so far: Figma's other three cards wait for their builders), ready-made
// packages priced live by the engine, the factory / project card, how it works and the
// installation note. "Talk to an engineer" and the factory card's "Book site survey" open the
// request form (issue 610). Indexable with an H1 and BreadcrumbList. 404 while the builder is off.

type Props = PageProps<"/[locale]/package-builder">;

// Prices and stock are today's: rendered per request, never cached.
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = (await params).locale as Locale;
  await requireBuilder();
  const t = await getTranslations({ locale, namespace: "builder" });
  const title = t("builderTitle");
  const description = t("metaDescription");
  const origin = siteUrl();
  return {
    title,
    description,
    alternates: await siteAlternates(builderPaths.hub, locale, origin, routing.locales),
    ...socialMetadata({
      title,
      description,
      url: localeUrl(builderPaths.hub, locale, origin),
      siteName: site.name,
      locale,
    }),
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

export default async function PackageBuilderHub({ params }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  await requireBuilder();
  const [t, tCommon, tCategory, messages, priced] = await Promise.all([
    getTranslations({ locale, namespace: "builder" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "category" }),
    getMessages({ locale }),
    readyPackagesPriced(),
  ]);
  const note = priced.find((r) => r)?.quote.note;
  // The factory / project card offers the shop's site survey: none when the shop has it off
  // (admin), or when no package could be priced to tell.
  const survey = surveyOffered(priced);
  const surveyText = surveyLabelKey(priced.find((r) => r));
  const surveyLabel =
    survey && surveyText
      ? surveyText.fee !== null
        ? t(surveyText.key, { fee: formatPrice(surveyText.fee) })
        : t(surveyText.key)
      : null;
  const bookLabel =
    surveyText && surveyText.fee !== null
      ? t("bookSurveyPaid", { fee: formatPrice(surveyText.fee) })
      : t("bookSurvey");
  const origin = siteUrl();
  const crumbs = [
    { name: tCommon("home"), path: "/" },
    { name: t("builderTitle"), path: builderPaths.hub },
  ];
  const card = "flex flex-col gap-3 rounded-card border border-line-default bg-surface-card p-5";
  const how = [
    [t("how1"), t("how1Text")],
    [t("how2"), t("how2Text")],
    [t("how3"), t("how3Text")],
    [t("how4"), t("how4Text")],
  ] as const;

  return (
    <main id="main" className="mx-auto flex max-w-page flex-col gap-6 px-gutter py-5 md:gap-8">
      {jsonLd(breadcrumbListJsonLd(crumbs, locale, origin))}
      <Breadcrumb
        label={tCategory("breadcrumb")}
        items={[
          { label: tCommon("home"), href: localePath("/", locale) },
          { label: t("builderTitle") },
        ]}
      />

      <header className="flex flex-col gap-4 rounded-card bg-surface-card p-5 md:p-8">
        <h1 className="text-h1 text-fg-primary">{t("hubTitle")}</h1>
        <p className="max-w-3xl text-body-lg text-fg-secondary">{t("hubIntro")}</p>
        <div className="flex flex-wrap gap-3">
          <ButtonLink href={localePath(builderPaths.cctv, locale)}>{t("startCctv")}</ButtonLink>
          <ButtonLink href={localePath(builderPaths.quick, locale)} variant="secondary">
            {t("quickQuoteCta")}
          </ButtonLink>
          <NextIntlClientProvider messages={{ builder: messages.builder }}>
            <LeadRequest
              kind="engineer"
              testId="hub-engineer"
              buttonProps={{ icon: <IconPhone size={16} /> }}
            >
              {t("talkEngineer")}
            </LeadRequest>
          </NextIntlClientProvider>
        </div>
        <ul className="flex flex-wrap gap-x-6 gap-y-2 text-body">
          <li className="inline-flex items-center gap-2 large-text:flex-wrap">
            <IconShield size={16} className="text-status-success-text" />
            <span className="font-semibold text-fg-primary large-text:flex-1">
              {t("trustChecked")}
            </span>
            <span className="text-fg-secondary large-text:basis-full">{t("trustCheckedText")}</span>
          </li>
          <li className="inline-flex items-center gap-2 large-text:flex-wrap">
            <IconPackage size={16} className="text-status-success-text" />
            <span className="font-semibold text-fg-primary large-text:flex-1">
              {t("trustStock")}
            </span>
            <span className="text-fg-secondary large-text:basis-full">{t("trustStockText")}</span>
          </li>
        </ul>
      </header>

      <section aria-labelledby="what-build" className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h2 id="what-build" className="text-h2 text-fg-primary">
            {t("whatBuild")}
          </h2>
          <p className="text-body text-fg-secondary">{t("whatBuildText")}</p>
        </div>
        <a
          href={localePath(builderPaths.cctv, locale)}
          className="flex items-start gap-4 rounded-card border-2 border-brand-primary bg-surface-card p-5 hover:bg-surface-page focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring md:max-w-xl"
        >
          <IconCamera size={28} className="shrink-0 text-brand-primary-text" />
          <span className="flex flex-col gap-1">
            <span className="inline-flex flex-wrap items-center gap-2">
              <span className="text-h3 text-fg-primary">{t("cctvCard")}</span>
              <Badge variant="accent">{t("popular")}</Badge>
            </span>
            <span className="text-body text-fg-secondary">{t("cctvCardText")}</span>
          </span>
        </a>
      </section>

      <section aria-labelledby="packages" className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h2 id="packages" className="text-h2 text-fg-primary">
            {t("packagesTitle")}
          </h2>
          <p className="text-body text-fg-secondary">{t("packagesText")}</p>
        </div>
        <NextIntlClientProvider messages={{ builder: messages.builder }}>
          <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {READY_PACKAGES.map((p, i) => {
              const result = priced[i];
              // Only a complete package from today's stock (never an out-of-stock part).
              if (result?.status !== "ok") return null;
              const cameras = p.answers.cameras.indoor + p.answers.cameras.outdoor;
              const days = result.storage?.days_continuous;
              return (
                <li
                  key={p.id}
                  id={`package-${p.id}`}
                  className={cx(card, "scroll-mt-24")}
                  data-testid={`package-${p.id}`}
                >
                  <h3 className="text-h3 text-fg-primary">{t(`pkg_${p.id}`)}</h3>
                  <p className="text-body text-fg-secondary">
                    {t("camerasCount", { count: cameras, n: formatNumber(cameras) })}
                  </p>
                  {days ? (
                    <p
                      className="text-caption font-semibold text-brand-primary-text"
                      data-testid="package-highlight"
                    >
                      {t("pkgHighlight", { days: formatNumber(days) })}
                    </p>
                  ) : null}
                  <ul className="flex flex-col gap-1 text-caption text-fg-secondary">
                    {result.lines.slice(0, 4).map((l) => (
                      <li key={`${l.role}-${l.variant_id}`} className="flex gap-1.5">
                        <IconCheck size={14} className="mt-0.5 shrink-0 text-status-success-text" />
                        <span lang="en">
                          {formatNumber(l.quantity)} × {l.title}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p
                    className="mt-auto text-h2 text-fg-primary tabular-nums"
                    data-testid="package-price"
                  >
                    {formatPrice(result.totals.total)}
                  </p>
                  <AddPackage source={{ kind: "preset", id: p.id }} label={t("addToCart")} />
                  <ButtonLink
                    href={`${localePath(builderPaths.cctv, locale)}?p=${encodeState({
                      answers: p.answers,
                      picks: {},
                      step: 2,
                    })}`}
                    variant="secondary"
                    block
                  >
                    {t("customise")}
                  </ButtonLink>
                </li>
              );
            })}
            {surveyLabel ? (
              <li
                id="package-factory"
                className={cx(card, "scroll-mt-24")}
                data-testid="package-factory"
              >
                <h3 className="text-h3 text-fg-primary">{t("factoryTitle")}</h3>
                <p className="text-body text-fg-secondary">{t("factoryText")}</p>
                <div className="mt-auto">
                  <LeadRequest
                    kind="site_survey"
                    testId="factory-survey"
                    buttonProps={{ block: true }}
                  >
                    {bookLabel}
                  </LeadRequest>
                </div>
              </li>
            ) : null}
          </ul>
        </NextIntlClientProvider>
        {note ? (
          <p className="text-caption text-fg-muted" data-testid="quote-note">
            {locale === "bn" && note.bn ? note.bn : note.en}
          </p>
        ) : null}
      </section>

      <section aria-labelledby="how" className="flex flex-col gap-4">
        <h2 id="how" className="text-h2 text-fg-primary">
          {t("howTitle")}
        </h2>
        <ol className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          {how.map(([title, text], i) => (
            <li key={title} className={card}>
              <span
                aria-hidden
                className="flex size-8 items-center justify-center rounded-full bg-brand-primary text-body font-semibold text-brand-on-primary"
              >
                {i + 1}
              </span>
              <h3 className="text-h3 text-fg-primary">{title}</h3>
              <p className="text-body text-fg-secondary">{text}</p>
            </li>
          ))}
        </ol>
        <p className="text-body text-fg-secondary">
          {t(
            priced.find((r) => r)?.installation.mode === "phone"
              ? "installNotePhone"
              : surveyLabel
                ? "installNote"
                : "installNoteQuoted",
          )}
        </p>
      </section>
    </main>
  );
}
