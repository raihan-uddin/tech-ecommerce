import { Breadcrumb, ButtonLink } from "@technova/ui";
import { CompareTrayHost } from "../../../components/compare/CompareTrayHost.tsx";
import { IconBolt } from "@technova/ui/icons";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { ClaimedBar, countdownLabels } from "../../../components/home/FlashDeals.tsx";
import { FlashCountdown, FlashDealGate } from "../../../components/home/FlashCountdown.tsx";
import { ProductGrid } from "../../../components/ProductGrid.tsx";
import { localeUrl } from "../../../i18n/alternates.ts";
import { routing } from "../../../i18n/routing.ts";
import { href } from "../../../lib/catalog/categories.ts";
import { formatDealEnd } from "../../../lib/catalog/flash-deal.ts";
import { getFlashDeal } from "../../../lib/data/flash-deal.ts";
import { routes } from "../../../lib/routes.ts";
import { socialMetadata } from "../../../lib/seo-metadata.ts";
import { site, siteUrl } from "../../../lib/site.ts";
import { breadcrumbListJsonLd } from "../../../lib/structured-data.ts";
import { siteAlternates } from "../../../lib/bangla-site.ts";

// Deals page /deals (issue 1073): every product of the flash deal that is live now, in the
// category listing's grid and cards, under the countdown and claimed bar of home Flash Deals
// (T-01 198:144). Figma has no frame for this page. Indexable only while a deal is live; without
// one it says so and is noindex (and out of the sitemap). Static like the home page: rebuilt when
// the `listing` tag is revalidated and at the deal's end time.

type Props = PageProps<"/[locale]/deals">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = (await params).locale as Locale;
  const [t, deal] = await Promise.all([
    getTranslations({ locale, namespace: "deals" }),
    getFlashDeal(),
  ]);
  const title = t("metaTitle");
  const description = t("metaDescription", { store: site.name });
  const origin = siteUrl();
  return {
    title,
    description,
    // No hreflang set on a noindex page.
    alternates: await siteAlternates(routes.deals, locale, origin, deal ? routing.locales : []),
    ...socialMetadata({
      title,
      description,
      url: localeUrl(routes.deals, locale, origin),
      siteName: site.name,
      locale,
    }),
    ...(deal ? {} : { robots: { index: false, follow: true } }),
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

export default async function DealsPage({ params }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const [t, tHome, tCommon, tCategory, tProduct, messages, deal] = await Promise.all([
    getTranslations({ locale, namespace: "deals" }),
    getTranslations({ locale, namespace: "home" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "category" }),
    getTranslations({ locale, namespace: "product" }),
    getMessages({ locale }),
    getFlashDeal(),
  ]);
  const origin = siteUrl();
  const crumbs = [
    { name: tCommon("home"), path: "/" },
    { name: t("title"), path: routes.deals },
  ];
  const empty = (
    <div className="flex flex-col items-start gap-4">
      <h1 className="text-h1 text-fg-primary">{t("emptyTitle")}</h1>
      <p className="text-body-lg text-fg-secondary">{t("emptyText")}</p>
      <ButtonLink href={href("/", locale)} variant="secondary">
        {t("emptyCta")}
      </ButtonLink>
    </div>
  );

  return (
    <main id="main" className="mx-auto flex max-w-page flex-col gap-5 px-gutter py-5 md:gap-6">
      {jsonLd(breadcrumbListJsonLd(crumbs, locale, origin))}
      <Breadcrumb
        label={tCategory("breadcrumb")}
        items={[{ label: tCommon("home"), href: href("/", locale) }, { label: t("title") }]}
      />
      {deal ? (
        <>
          {/* At the end time the browser swaps the deal for the "no deal" text, like the server. */}
          <FlashDealGate endsAt={deal.endsAt} fallback={empty}>
            {/* Inside the gate: the product list goes with the deal at the end time. */}
            {jsonLd({
              "@context": "https://schema.org",
              "@type": "ItemList",
              numberOfItems: deal.products.length,
              itemListElement: deal.products.map((p, i) => ({
                "@type": "ListItem",
                position: i + 1,
                url: localeUrl(p.path, locale, origin),
                name: p.title,
              })),
            })}
            <header
              data-testid="deals-header"
              className="flex flex-col gap-4 rounded-2xl border-2 border-brand-accent bg-surface-card p-4 md:gap-5 md:p-6"
            >
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <IconBolt size={28} className="text-fg-primary max-md:size-5.25" />
                <h1 className="text-h3 font-bold text-fg-primary md:text-h2">
                  {t("title")}
                  <FlashCountdown
                    endsAt={deal.endsAt}
                    variant="inline"
                    labels={countdownLabels(tHome)}
                    className="md:hidden"
                  />
                </h1>
                <p className="sr-only">
                  <time dateTime={deal.endsAt}>
                    {tHome("flashEndsAt", { date: formatDealEnd(deal.endsAt, locale) })}
                  </time>
                </p>
                <FlashCountdown
                  endsAt={deal.endsAt}
                  variant="boxes"
                  labels={countdownLabels(tHome)}
                  className="max-md:hidden"
                />
              </div>
              {deal.claimed ? <ClaimedBar claimed={deal.claimed} t={tHome} /> : null}
              <p className="text-body text-fg-secondary">
                {t("count", {
                  count: deal.products.length,
                  n: String(deal.products.length),
                })}
              </p>
            </header>
            <ProductGrid
              products={deal.products}
              locale={locale}
              t={tProduct}
              priorityCount={2}
              headingLevel={2}
              columns={5}
              quickView={{ cart: messages.cart }}
              gaList={{ id: "deals", name: "Flash deals" }}
            />
          </FlashDealGate>
        </>
      ) : (
        empty
      )}
      <CompareTrayHost locale={locale} />
    </main>
  );
}
