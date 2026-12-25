import { campaignIndexable, campaignState } from "@technova/clients/campaign-pages";
import { CompareTrayHost } from "../../../../components/compare/CompareTrayHost.tsx";
import { Alert, Breadcrumb, ButtonLink, cx } from "@technova/ui";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { getImageProps } from "next/image";
import { notFound } from "next/navigation";
import { cache } from "react";
import { FlashDealGate } from "../../../../components/home/FlashCountdown.tsx";
import { CampaignCountdown } from "../../../../components/offers/CampaignCountdown.tsx";
import { ProductGrid } from "../../../../components/ProductGrid.tsx";
import { localeUrl } from "../../../../i18n/alternates.ts";
import { routing } from "../../../../i18n/routing.ts";
import {
  campaignDay,
  campaignItemListJsonLd,
  campaignPath,
  ownText,
} from "../../../../lib/catalog/campaigns.ts";
import { href } from "../../../../lib/catalog/categories.ts";
import { formatDealEnd } from "../../../../lib/catalog/flash-deal.ts";
import { getCampaignProducts, getCampaigns } from "../../../../lib/data/campaigns.ts";
import { routes } from "../../../../lib/routes.ts";
import { excerpt, fitTitle } from "../../../../lib/seo-fit.ts";
import { socialMetadata } from "../../../../lib/seo-metadata.ts";
import { site, siteUrl } from "../../../../lib/site.ts";
import { breadcrumbListJsonLd } from "../../../../lib/structured-data.ts";
import { siteAlternates } from "../../../../lib/bangla-site.ts";

// Campaign landing page /campaign/{slug} (issue 244; F-53 252:61884, phones M30 137:2009,
// tablets T53 171:9632), kept in admin → Campaign pages. Hero with the dates and, while live, a
// countdown; then the campaign's products at their real prices (a strike-through only where a
// sale price list really lowers the price) and the shop's terms. Before the start: noindex and
// "starts …". After the end the URL stays (200, indexable, it keeps its rankings) with an
// "ended, see current offers" notice and no countdown.
//
// Left out as unbacked (owner rule: true offers only): Figma's coupon cards (no public coupon
// list), bank & wallet offers (no such offers in the shop), and the headline's discount and
// cashback claims (the shop writes its own title).

type Props = PageProps<"/[locale]/campaign/[slug]">;

const load = cache(async (slug: string) => {
  const now = Date.now();
  const campaign = (await getCampaigns()).find((c) => c.slug === slug);
  if (!campaign) notFound();
  const products = await getCampaignProducts(campaign, now);
  return { campaign, products, now, state: campaignState(campaign, now) };
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale: raw, slug } = await params;
  const locale = raw as Locale;
  const { campaign, now } = await load(slug);
  const t = await getTranslations({ locale, namespace: "campaign" });
  const title = campaign.title[locale];
  const intro = ownText(campaign.intro, locale);
  const description =
    (intro && excerpt(intro)) || t("metaDescription", { title, store: site.name });
  const indexable = campaignIndexable(campaign, now);
  const path = campaignPath(campaign.slug);
  const origin = siteUrl();
  return {
    title: fitTitle([title], site.name).title,
    description,
    // No hreflang set on a noindex page.
    alternates: await siteAlternates(path, locale, origin, indexable ? routing.locales : []),
    ...socialMetadata({
      title,
      description,
      url: localeUrl(path, locale, origin),
      ...(campaign.image ? { image: campaign.image } : {}),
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

/** The uploaded hero photo behind the text, with its phone crop (art direction). */
function HeroPhoto({ src, mobile }: { src: string; mobile?: string | undefined }) {
  const load = { loading: "eager", fetchPriority: "high" } as const;
  const { props: img } = getImageProps({
    src,
    alt: "",
    width: 1600,
    height: 800,
    sizes: "(min-width: 80rem) 1280px, 100vw",
    ...load,
  });
  const phone = mobile
    ? getImageProps({ src: mobile, alt: "", width: 1080, height: 608, sizes: "100vw", ...load })
        .props
    : null;
  return (
    <div aria-hidden="true" className="absolute inset-0 -z-10">
      <picture>
        {phone ? (
          <source media="(max-width: 767px)" srcSet={phone.srcSet} sizes={phone.sizes} />
        ) : null}
        <img {...img} alt="" className="size-full object-cover" />
      </picture>
      {/* The words sit on the photo: an even shade keeps them readable (AA). */}
      <span className="absolute inset-0 bg-surface-hero/80" />
    </div>
  );
}

export default async function CampaignPage({ params }: Props) {
  const { locale: raw, slug } = await params;
  const locale = raw as Locale;
  setRequestLocale(locale);
  const [{ campaign, products, now, state }, t, tOffers, tHome, tCommon, tCategory, tProduct] =
    await Promise.all([
      load(slug),
      getTranslations({ locale, namespace: "campaign" }),
      getTranslations({ locale, namespace: "offers" }),
      getTranslations({ locale, namespace: "home" }),
      getTranslations({ locale, namespace: "common" }),
      getTranslations({ locale, namespace: "category" }),
      getTranslations({ locale, namespace: "product" }),
    ]);
  const origin = siteUrl();
  const title = campaign.title[locale];
  const path = campaignPath(campaign.slug);
  const intro = ownText(campaign.intro, locale);
  const terms = ownText(campaign.terms, locale);
  const crumbs = [
    { name: tCommon("home"), path: "/" },
    { name: tOffers("title"), path: routes.offers },
    { name: title, path },
  ];
  const dates = t("dates", {
    start: campaignDay(campaign.startsAt, locale),
    end: campaignDay(campaign.endsAt, locale, { exclusiveEnd: true }),
  });
  const labels = {
    days: tOffers("days"),
    hours: tHome("flashHours"),
    minutes: tHome("flashMinutes"),
    seconds: tHome("flashSeconds"),
  };
  const ended = (
    <Alert variant="info" title={t("endedTitle")} data-testid="campaign-ended">
      {/* The button goes under the text: beside it, phones squeeze the text into a column. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p>
          {t("endedText", {
            date: campaignDay(campaign.endsAt, locale, { year: true, exclusiveEnd: true }),
          })}
        </p>
        <ButtonLink href={href(routes.offers, locale)} variant="secondary" size="md">
          {t("endedCta")}
        </ButtonLink>
      </div>
    </Alert>
  );

  return (
    <main id="main" className="mx-auto flex max-w-page flex-col gap-5 px-gutter py-5 md:gap-6">
      {jsonLd(breadcrumbListJsonLd(crumbs, locale, origin))}
      {products.length
        ? jsonLd(campaignItemListJsonLd(campaign, products, locale, origin, now))
        : null}
      <Breadcrumb
        label={tCategory("breadcrumb")}
        items={[
          { label: tCommon("home"), href: href("/", locale) },
          { label: tOffers("title"), href: href(routes.offers, locale) },
          { label: title },
        ]}
      />
      {state === "ended" ? ended : null}
      <header
        data-testid="campaign-hero"
        data-state={state}
        className={cx(
          "relative isolate flex flex-col items-center gap-4 overflow-hidden rounded-2xl bg-surface-hero px-4 py-8 text-center text-fg-inverse md:gap-5 md:px-8 md:py-14",
        )}
      >
        {campaign.image ? <HeroPhoto src={campaign.image} mobile={campaign.imageMobile} /> : null}
        <p className="rounded-full bg-fg-inverse/15 px-3 py-1 text-caption font-semibold">
          {dates}
        </p>
        <h1 className="max-w-200 text-h1 md:text-display">{title}</h1>
        {intro ? (
          <p className="max-w-160 text-body-lg whitespace-pre-line text-fg-inverse-muted">
            {intro}
          </p>
        ) : null}
        {state === "live" ? (
          <>
            <p className="sr-only">
              <time dateTime={campaign.endsAt}>
                {t("endsOn", { date: formatDealEnd(campaign.endsAt, locale) })}
              </time>
            </p>
            {/* At the end time the browser swaps the countdown for "ended", like the server. */}
            <FlashDealGate
              endsAt={campaign.endsAt}
              fallback={<p className="text-body-lg font-semibold">{t("endedTitle")}</p>}
            >
              <CampaignCountdown endsAt={campaign.endsAt} labels={labels} tone="dark" />
            </FlashDealGate>
          </>
        ) : null}
        {state === "upcoming" ? (
          <p className="text-body-lg font-semibold">
            <time dateTime={campaign.startsAt}>
              {t("startsOn", { date: formatDealEnd(campaign.startsAt, locale) })}
            </time>
          </p>
        ) : null}
      </header>
      {state === "upcoming" ? (
        <Alert variant="info" data-testid="campaign-upcoming">
          {t("upcomingNote")}
        </Alert>
      ) : null}
      <section aria-labelledby="campaign-products" className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h2 id="campaign-products" className="text-h2 text-fg-primary">
            {t("productsTitle")}
          </h2>
          {products.length ? (
            <p className="text-body text-fg-secondary">
              {t("count", { count: products.length, n: String(products.length) })}
            </p>
          ) : null}
        </div>
        {products.length ? (
          <ProductGrid
            products={products}
            locale={locale}
            t={tProduct}
            priorityCount={campaign.image ? 0 : 2}
            headingLevel={3}
            columns={5}
            quickView
            gaList={{ id: `campaign-${campaign.slug}`, name: title }}
          />
        ) : (
          <p className="text-body text-fg-secondary">{t("empty")}</p>
        )}
      </section>
      {terms ? (
        <section
          aria-labelledby="campaign-terms"
          className="flex flex-col gap-2 rounded-2xl border border-line-default bg-surface-card p-4 md:p-6"
        >
          <h2 id="campaign-terms" className="text-h4 text-fg-primary">
            {t("terms")}
          </h2>
          <p className="text-body whitespace-pre-line text-fg-secondary">{terms}</p>
        </section>
      ) : null}
      <CompareTrayHost locale={locale} />
    </main>
  );
}
