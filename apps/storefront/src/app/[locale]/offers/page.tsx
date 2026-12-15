import { Breadcrumb, ButtonLink, SectionTitle, Tabs } from "@technova/ui";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { FlashDealGate } from "../../../components/home/FlashCountdown.tsx";
import { CampaignCountdown } from "../../../components/offers/CampaignCountdown.tsx";
import { OfferCard, type Offer } from "../../../components/offers/OfferCard.tsx";
import { ProductGrid } from "../../../components/ProductGrid.tsx";
import { localeUrl, pageAlternates } from "../../../i18n/alternates.ts";
import { routing } from "../../../i18n/routing.ts";
import {
  campaignDay,
  campaignPath,
  liveCampaigns,
  ownText,
} from "../../../lib/catalog/campaigns.ts";
import { href } from "../../../lib/catalog/categories.ts";
import { formatDealEnd } from "../../../lib/catalog/flash-deal.ts";
import { getCampaigns } from "../../../lib/data/campaigns.ts";
import { getFlashDeal } from "../../../lib/data/flash-deal.ts";
import { routes } from "../../../lib/routes.ts";
import { socialMetadata } from "../../../lib/seo-metadata.ts";
import { site, siteUrl } from "../../../lib/site.ts";
import { breadcrumbListJsonLd } from "../../../lib/structured-data.ts";

// Offers hub /offers (issue 243; F-08 252:43475, no phone frame: one column). Only what is
// running now: the live campaigns (admin → Campaign pages) and the live flash deal (issue 1073).
// The first to end is the banner with its countdown; the cards can be filtered by type when
// there is more than one type; the flash deal's first products are "Today's Hot Deals".
// Nothing running: an empty state, noindex, and out of the sitemap.
//
// Left out as unbacked (owner rule: true offers only): Figma's bank, bundle, exchange, student
// and corporate offer types and the coupon codes block (the shop has no public coupon list).
// They come back when the shop really has them.

type Props = PageProps<"/[locale]/offers">;

const HOT_DEALS = 5;

async function load() {
  const now = Date.now();
  const [campaigns, deal] = await Promise.all([getCampaigns(), getFlashDeal(new Date(now))]);
  return { live: liveCampaigns(campaigns, now), deal };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = (await params).locale as Locale;
  const [t, { live, deal }] = await Promise.all([
    getTranslations({ locale, namespace: "offers" }),
    load(),
  ]);
  const any = live.length > 0 || deal !== null;
  const title = t("metaTitle");
  const description = t("metaDescription", { store: site.name });
  const origin = siteUrl();
  return {
    title,
    description,
    // No hreflang set on a noindex page.
    alternates: pageAlternates(routes.offers, locale, origin, any ? routing.locales : []),
    ...socialMetadata({
      title,
      description,
      url: localeUrl(routes.offers, locale, origin),
      siteName: site.name,
      locale,
    }),
    ...(any ? {} : { robots: { index: false, follow: true } }),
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

export default async function OffersPage({ params }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const [t, tHome, tCommon, tCategory, tProduct, messages, { live, deal }] = await Promise.all([
    getTranslations({ locale, namespace: "offers" }),
    getTranslations({ locale, namespace: "home" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "category" }),
    getTranslations({ locale, namespace: "product" }),
    getMessages({ locale }),
    load(),
  ]);
  const origin = siteUrl();
  const crumbs = [
    { name: tCommon("home"), path: "/" },
    { name: t("title"), path: routes.offers },
  ];
  const labels = {
    days: t("days"),
    hours: tHome("flashHours"),
    minutes: tHome("flashMinutes"),
    seconds: tHome("flashSeconds"),
  };

  const flashOffer: Offer | null = deal
    ? {
        kind: "flash",
        type: t("typeFlash"),
        title: t("flashCardTitle", {
          count: deal.products.length,
          n: String(deal.products.length),
        }),
        valid: t("validTill", { date: formatDealEnd(deal.endsAt, locale) }),
        href: href(routes.deals, locale),
        linkLabel: t("viewDetailsOf", { title: tHome("flashDeals") }),
        linkText: t("viewDetails"),
      }
    : null;
  const campaignOffers: Offer[] = live.map((c) => ({
    kind: "campaign",
    type: t("typeCampaign"),
    title: c.title[locale],
    text: ownText(c.intro, locale),
    valid: t("validTill", { date: campaignDay(c.endsAt, locale, { exclusiveEnd: true }) }),
    href: href(campaignPath(c.slug), locale),
    linkLabel: t("viewDetailsOf", { title: c.title[locale] }),
    linkText: t("viewDetails"),
  }));
  const offers = [...(flashOffer ? [flashOffer] : []), ...campaignOffers];
  const grid = (list: readonly Offer[]) => (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {list.map((o, i) => (
        <OfferCard key={o.href} offer={o} index={i} />
      ))}
    </div>
  );

  // The banner: the campaign that ends first, else the flash deal.
  const top = live[0];
  const banner = top
    ? {
        eyebrow: `${t("typeCampaign")} · ${campaignDay(top.startsAt, locale)} – ${campaignDay(top.endsAt, locale, { exclusiveEnd: true })}`,
        title: top.title[locale],
        text: ownText(top.intro, locale),
        endsAt: top.endsAt,
        href: href(campaignPath(top.slug), locale),
      }
    : deal
      ? {
          eyebrow: t("typeFlash"),
          title: tHome("flashDeals"),
          text: flashOffer?.title,
          endsAt: deal.endsAt,
          href: href(routes.deals, locale),
        }
      : null;

  return (
    <main id="main" className="mx-auto flex max-w-page flex-col gap-5 px-gutter py-5 md:gap-6">
      {jsonLd(breadcrumbListJsonLd(crumbs, locale, origin))}
      <Breadcrumb
        label={tCategory("breadcrumb")}
        items={[{ label: tCommon("home"), href: href("/", locale) }, { label: t("title") }]}
      />
      <h1 className="text-h2 text-fg-primary">{t("title")}</h1>
      {!banner ? (
        <div data-testid="offers-empty" className="flex flex-col items-start gap-4">
          <h2 className="text-h3 text-fg-primary">{t("emptyTitle")}</h2>
          <p className="text-body-lg text-fg-secondary">{t("emptyText")}</p>
          <ButtonLink href={href("/", locale)} variant="secondary">
            {t("emptyCta")}
          </ButtonLink>
        </div>
      ) : (
        <>
          <section
            data-testid="offers-banner"
            aria-labelledby="offers-banner-title"
            className="relative flex flex-col gap-4 rounded-2xl bg-linear-to-r/srgb from-promo-orange-from to-promo-orange-to p-5 text-fg-inverse md:flex-row md:items-center md:justify-between md:p-7"
          >
            <div className="flex min-w-0 flex-col gap-2">
              <p className="text-caption font-semibold uppercase">{banner.eyebrow}</p>
              <h2 id="offers-banner-title" className="text-h2 md:text-h1">
                <a
                  href={banner.href}
                  className="rounded-xs outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-focus-ring"
                >
                  {banner.title}
                </a>
              </h2>
              {banner.text ? <p className="line-clamp-2 text-body">{banner.text}</p> : null}
            </div>
            <div className="flex shrink-0 flex-col gap-2 md:items-center">
              <p className="text-body-sm font-medium">
                {t("endsIn")}
                <span className="sr-only">
                  {" "}
                  <time dateTime={banner.endsAt}>{formatDealEnd(banner.endsAt, locale)}</time>
                </span>
              </p>
              <FlashDealGate endsAt={banner.endsAt}>
                <CampaignCountdown endsAt={banner.endsAt} labels={labels} tone="banner" />
              </FlashDealGate>
            </div>
          </section>
          {flashOffer && campaignOffers.length ? (
            <Tabs
              variant="pill"
              label={t("tabsLabel")}
              className="flex flex-col gap-4"
              items={[
                {
                  id: "all",
                  label: t("tabAll", { n: String(offers.length) }),
                  panel: grid(offers),
                },
                { id: "flash", label: t("tabFlash"), panel: grid([flashOffer]) },
                { id: "campaigns", label: t("tabCampaigns"), panel: grid(campaignOffers) },
              ]}
            />
          ) : (
            grid(offers)
          )}
          {deal ? (
            // The hot deals leave with the deal at its end time (the server stops rendering them).
            <FlashDealGate endsAt={deal.endsAt}>
              <section aria-labelledby="offers-hot-deals" className="flex flex-col gap-4">
                <SectionTitle
                  id="offers-hot-deals"
                  title={t("hotDeals")}
                  subtitle={t("hotDealsText")}
                  link={{ href: href(routes.deals, locale), label: tHome("viewAll") }}
                />
                <ProductGrid
                  products={deal.products.slice(0, HOT_DEALS)}
                  locale={locale}
                  t={tProduct}
                  headingLevel={3}
                  columns={5}
                  quickView={{ cart: messages.cart }}
                  gaList={{ id: "offers", name: "Offers hot deals" }}
                />
              </section>
            </FlashDealGate>
          ) : null}
        </>
      )}
    </main>
  );
}
