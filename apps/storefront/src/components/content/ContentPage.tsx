import { ButtonLink, cx } from "@technova/ui";
import { IconCheck } from "@technova/ui/icons";
import type { Metadata } from "next";
import { NextIntlClientProvider, type Locale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { notFound, permanentRedirect } from "next/navigation";
import { localePath, localeUrl, pageAlternates } from "../../i18n/alternates.ts";
import { routing } from "../../i18n/routing.ts";
import { contentIndexable, fillText, splitPolicy } from "../../lib/content-doc.ts";
import {
  contentPaths,
  contentValues,
  getContentDoc,
  renderContent,
  renderFaq,
  type ContentSlug,
} from "../../lib/content.ts";
import { addressLine, type BusinessSettings } from "../../lib/data/settings.ts";
import { TRACKING_MESSAGE_KEYS } from "../../lib/orders.ts";
import { accountsLive, routes } from "../../lib/routes.ts";
import { site, siteUrl } from "../../lib/site.ts";
import { faqPageJsonLd } from "../../lib/structured-data.ts";
import { ContactForm } from "./ContactForm.tsx";
import { FaqList } from "./FaqList.tsx";
import { TrackOrderForm } from "../track/TrackOrderForm.tsx";

// Info and policy pages (#757) from the client's Markdown: F-45 Policy Page Template (252:59655),
// side menu of the client's pages + text card. No mobile frame: phones get the card only (the
// footer lists the same pages).

type Props = { params: Promise<{ locale: string }> };

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

// Markdown HTML styled with the type scale and colour tokens (F-45: H1, H2, Body/Large).
const prose = cx(
  "flex min-w-0 flex-1 flex-col gap-4 text-body-lg text-fg-secondary",
  "[&_h1]:text-h1 [&_h1]:text-fg-primary [&_h2]:mt-2 [&_h2]:text-h2 [&_h2]:text-fg-primary",
  "[&_h3]:text-h3 [&_h3]:text-fg-primary [&_strong]:font-semibold [&_strong]:text-fg-primary",
  "[&_a]:rounded-xs [&_a]:text-brand-primary-text [&_a]:underline",
  "[&_a:focus-visible]:outline-2 [&_a:focus-visible]:outline-offset-2 [&_a:focus-visible]:outline-focus-ring",
  "[&_ol]:list-decimal [&_ol]:ps-6 [&_ul]:list-disc [&_ul]:ps-6 [&_li+li]:mt-1",
  "[&_table]:w-full [&_table]:border-collapse [&_table]:text-body",
  "[&_td]:border [&_td]:border-line-default [&_td]:px-3 [&_td]:py-2 [&_td]:align-top",
  "[&_th]:border [&_th]:border-line-default [&_th]:bg-surface-page [&_th]:px-3 [&_th]:py-2 [&_th]:text-start [&_th]:font-semibold [&_th]:text-fg-primary",
);

const DAY: Record<string, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

/** Showroom / contact page: LocalBusiness (ElectronicsStore), technical-seo-spec §4. */
function localBusiness(s: BusinessSettings, url: string) {
  const a = s.address?.en;
  return {
    "@context": "https://schema.org",
    "@type": "ElectronicsStore",
    name: s.trading_name?.en || site.name,
    url,
    ...(s.hotline ? { telephone: s.hotline } : {}),
    ...(s.emails?.info ? { email: s.emails.info } : {}),
    ...(a
      ? {
          address: {
            "@type": "PostalAddress",
            streetAddress: addressLine(s, "en"),
            addressLocality: a.city,
            postalCode: a.postcode,
            addressCountry: s.address?.country ?? "BD",
          },
        }
      : {}),
    ...(s.address?.lat !== undefined && s.address.lng !== undefined
      ? { geo: { "@type": "GeoCoordinates", latitude: s.address.lat, longitude: s.address.lng } }
      : {}),
    openingHoursSpecification: (s.opening_hours ?? [])
      .filter((h) => !h.closed && h.open && h.close)
      .map((h) => ({
        "@type": "OpeningHoursSpecification",
        dayOfWeek: `https://schema.org/${DAY[h.day]}`,
        opens: h.open,
        closes: h.close,
      })),
  };
}

/** generateMetadata + page for one content route, e.g. `contentRoute("about")`. */
export function contentRoute(slug: ContentSlug) {
  const path = contentPaths[slug];

  async function generateMetadata({ params }: Props): Promise<Metadata> {
    const locale = (await params).locale as Locale;
    const doc = getContentDoc(slug, locale);
    if (!doc && slug === "track-order" && !getContentDoc(slug, "en")) {
      // No help text from this client: the page is the lookup form alone (#710).
      const t = await getTranslations({ locale, namespace: "track" });
      return {
        title: t("title"),
        description: t("description"),
        alternates: pageAlternates(path, locale, siteUrl(), routing.locales),
      };
    }
    if (!doc) return {};
    const { values } = await contentValues(locale);
    const title = doc.seoTitle && fillText(doc.seoTitle, values);
    const description = doc.seoDescription && fillText(doc.seoDescription, values);
    return {
      // The layout template adds the shop's display name, as on every other page.
      title: title || doc.title,
      ...(description ? { description } : {}),
      // hreflang only between approved (indexable) versions, as in the sitemap; none on a draft.
      alternates: pageAlternates(
        path,
        locale,
        siteUrl(),
        contentIndexable(doc)
          ? routing.locales.filter((l) => contentIndexable(getContentDoc(slug, l)))
          : [],
      ),
      // Unapproved text (#671) stays out of search results (same rule as the sitemap).
      ...(contentIndexable(doc) ? {} : { robots: { index: false, follow: true } }),
    };
  }

  async function ContentRoutePage({ params }: Props) {
    const locale = (await params).locale as Locale;
    const doc = getContentDoc(slug, locale);
    if (!doc) {
      // Not translated yet: the English page (lead rule, 3 Dec 2026).
      if (locale !== "en" && getContentDoc(slug, "en")) permanentRedirect(localePath(path, "en"));
      // The order lookup needs no text from the client (#710).
      if (slug !== "track-order") notFound();
    }
    setRequestLocale(locale);
    const [{ values, settings }, t, tAccount, tTrack, messages] = await Promise.all([
      contentValues(locale),
      getTranslations({ locale, namespace: "content" }),
      getTranslations({ locale, namespace: "account" }),
      getTranslations({ locale, namespace: "track" }),
      getMessages({ locale }),
    ]);
    // FAQ (#527): `##` topics and `###` questions of the Markdown (parseFaq).
    const faq = slug === "faq" && doc ? renderFaq(doc, values) : undefined;
    // Policy template (252:59655): caption under the title, then the summary box. Other pages
    // have neither, so they keep the single Markdown render.
    const policy = doc && !faq ? splitPolicy(doc.body) : undefined;
    const summaryItems = (policy?.summary ?? []).flatMap((line) => {
      const filled = fillText(line, values);
      return filled ? [filled] : [];
    });
    const showPolicy = !!(policy && (policy.updated || summaryItems.length));
    const pages = (Object.keys(contentPaths) as ContentSlug[]).flatMap((s) => {
      const d = getContentDoc(s, locale);
      return d ? [{ slug: s, title: d.title }] : [];
    });

    return (
      <main id="main" className="mx-auto flex max-w-page items-start gap-10 px-gutter pt-5 pb-20">
        {slug === "contact" && settings ? (
          <script
            type="application/ld+json"
            // JSON.stringify output with "<" escaped cannot close the script element.
            dangerouslySetInnerHTML={{
              __html: JSON.stringify(
                localBusiness(settings, localeUrl(path, locale, siteUrl())),
              ).replace(/</g, "\\u003c"),
            }}
          />
        ) : null}
        {faq?.groups.length ? (
          <script
            type="application/ld+json"
            // JSON.stringify output with "<" escaped cannot close the script element.
            dangerouslySetInnerHTML={{
              __html: JSON.stringify(faqPageJsonLd(faq.groups.flatMap((g) => g.items))).replace(
                /</g,
                "\\u003c",
              ),
            }}
          />
        ) : null}
        {pages.length > 1 ? (
          <nav
            aria-label={t("pages")}
            className="w-70 shrink-0 rounded-card border border-line-default bg-surface-card p-3 max-lg:hidden"
          >
            <ul className="flex flex-col gap-1">
              {pages.map((p) => (
                <li key={p.slug}>
                  <a
                    href={localePath(contentPaths[p.slug], locale)}
                    aria-current={p.slug === slug ? "page" : undefined}
                    className={cx(
                      "block rounded-md px-3 py-2.5 text-body",
                      p.slug === slug
                        ? "bg-brand-primary-soft font-semibold text-brand-primary-text"
                        : "font-medium text-fg-secondary hover:text-brand-primary-text",
                      focus,
                    )}
                  >
                    {p.title}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
        <div className="flex min-w-0 flex-1 flex-col gap-5">
          {/* Guest order lookup (#710). The page stays static: no session is read here, and the
              answer is fetched by the form's server action. */}
          {slug === "track-order" ? (
            <section className="flex flex-col gap-5 rounded-card border border-line-default bg-surface-card p-5 md:p-10">
              <div className="flex flex-col gap-2">
                <h1 className="text-h1 text-fg-primary">{tTrack("title")}</h1>
                <p className="text-body-lg text-fg-secondary">{tTrack("intro")}</p>
              </div>
              <NextIntlClientProvider
                messages={{
                  track: messages.track,
                  account: Object.fromEntries(
                    TRACKING_MESSAGE_KEYS.map((k) => [k, messages.account[k]]),
                  ) as unknown as typeof messages.account,
                }}
              >
                <TrackOrderForm />
              </NextIntlClientProvider>
              {accountsLive ? (
                <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line-default pt-5">
                  <p className="min-w-0 flex-1 text-body text-fg-secondary">
                    {tAccount("seeOrdersText")}
                  </p>
                  <ButtonLink href={localePath(routes.accountOrders, locale)} variant="secondary">
                    {tAccount("seeOrders")}
                  </ButtonLink>
                </div>
              ) : null}
            </section>
          ) : null}
          {doc ? (
            <article
              className={cx(
                // The summary title is 14px. `prose` restyles every h2, so it stays on the
                // Markdown only when the summary box is a sibling.
                showPolicy ? "flex min-w-0 flex-1 flex-col gap-4" : prose,
                "rounded-card border border-line-default bg-surface-card p-5 md:p-10",
              )}
            >
              {faq ? (
                <>
                  {/* Our own Markdown (repo); setting values are escaped when filled. */}
                  <div
                    className="flex flex-col gap-4"
                    dangerouslySetInnerHTML={{ __html: faq.introHtml }}
                  />
                  <FaqList groups={faq.groups} />
                </>
              ) : showPolicy && policy ? (
                <>
                  <div className="flex flex-col gap-2">
                    <h1 className="text-h1 text-fg-primary">{doc.title}</h1>
                    {policy.updated ? (
                      <p data-testid="last-updated" className="text-caption text-fg-muted">
                        {fillText(policy.updated, values) ?? policy.updated}
                      </p>
                    ) : null}
                  </div>
                  {summaryItems.length > 0 && policy.summaryTitle ? (
                    <section
                      data-testid="in-short"
                      className="rounded-card bg-brand-primary-soft p-summary"
                    >
                      <h2 className="text-body font-semibold text-fg-primary">
                        {policy.summaryTitle}
                      </h2>
                      <ul className="mt-3 flex flex-col gap-2">
                        {summaryItems.map((item) => (
                          <li
                            key={item}
                            className="flex items-start gap-2 text-body text-fg-secondary"
                          >
                            <IconCheck
                              size={16}
                              className="mt-0.5 shrink-0 text-status-success-text"
                              aria-hidden="true"
                            />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </section>
                  ) : null}
                  <div
                    className={cx(prose, "flex-1")}
                    // Our own Markdown (repo); setting values are escaped when filled (lib/content-doc.ts).
                    dangerouslySetInnerHTML={{
                      __html: renderContent({ ...doc, body: policy.body }, values),
                    }}
                  />
                </>
              ) : (
                <div
                  className="flex flex-col gap-4"
                  // Our own Markdown (repo); setting values are escaped when filled (lib/content-doc.ts).
                  dangerouslySetInnerHTML={{ __html: renderContent(doc, values) }}
                />
              )}
            </article>
          ) : null}
          {slug === "contact" ? (
            <section className="rounded-card border border-line-default bg-surface-card p-5 md:p-10">
              <NextIntlClientProvider messages={{ contact: messages.contact }}>
                <ContactForm hotline={values["contact.hotline"]} />
              </NextIntlClientProvider>
            </section>
          ) : null}
        </div>
      </main>
    );
  }

  return { generateMetadata, ContentRoutePage };
}
