import { cx } from "@technova/ui";
import { IconCheck } from "@technova/ui/icons";
import type { Metadata } from "next";
import { NextIntlClientProvider, type Locale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { notFound, permanentRedirect } from "next/navigation";
import { localePath, localeUrl } from "../../i18n/alternates.ts";
import { routing } from "../../i18n/routing.ts";
import { POLICY_SLUGS, infoPage } from "../../lib/cms/info-pages.ts";
import {
  contentIndexable,
  fillText,
  numberPolicySections,
  splitPolicy,
} from "../../lib/content-doc.ts";
import {
  contentPaths,
  contentValues,
  getContentDoc,
  renderContent,
  renderFaq,
  type ContentSlug,
} from "../../lib/content.ts";
import { contentNav, resolveContentPage, unpublishedPages } from "../../lib/data/cms-pages.ts";
import { fitTitle } from "../../lib/seo-fit.ts";
import { socialMetadata } from "../../lib/seo-metadata.ts";
import { site, siteUrl } from "../../lib/site.ts";
import { faqPageJsonLd, localBusiness } from "../../lib/structured-data.ts";
import { ContactForm } from "./ContactForm.tsx";
import { FaqList } from "./FaqList.tsx";
import { siteAlternates } from "../../lib/bangla-site.ts";

// Info and policy pages (#757) from the client's Markdown: F-45 Policy Page Template (252:59655),
// side menu of the client's pages + text card. No mobile frame: phones get the card only (the
// footer lists the same pages).

type Props = { params: Promise<{ locale: string }> };

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

// Markdown HTML styled with the type scale and colour tokens (F-45: H1, H2, Body/Large).
export const prose = cx(
  "flex min-w-0 flex-1 flex-col gap-4 text-body-lg text-fg-secondary",
  "[&_h1]:text-h1 [&_h1]:text-fg-primary [&_h2]:mt-2 [&_h2]:text-h2 [&_h2]:text-fg-primary",
  "[&_h3]:text-h3 [&_h3]:text-fg-primary [&_strong]:font-semibold [&_strong]:text-fg-primary",
  "[&_a]:rounded-xs [&_a]:text-brand-primary-text [&_a]:underline",
  "[&_a:focus-visible]:outline-2 [&_a:focus-visible]:outline-offset-2 [&_a:focus-visible]:outline-focus-ring",
  "[&_ol]:list-decimal [&_ol]:ps-6 [&_ul]:list-disc [&_ul]:ps-6 [&_li+li]:mt-1",
  "[&_table]:w-full [&_table]:border-collapse [&_table]:text-body",
  "[&_td]:border [&_td]:border-line-default [&_td]:px-3 [&_td]:py-2 [&_td]:align-top",
  "[&_th]:border [&_th]:border-line-default [&_th]:bg-surface-page [&_th]:px-3 [&_th]:py-2 [&_th]:text-start [&_th]:font-semibold [&_th]:text-fg-primary",
  "large-text:[&_td]:px-1.5 large-text:[&_th]:px-1.5",
);

/**
 * generateMetadata + page for one content route, e.g. `contentRoute("about")`. `resolve` is the
 * published page or the Markdown file; only the staff draft preview (issue 580) passes another.
 */
export function contentRoute(slug: ContentSlug, resolve = resolveContentPage) {
  const path = contentPaths[slug];

  async function generateMetadata({ params }: Props): Promise<Metadata> {
    const locale = (await params).locale as Locale;
    const resolved = await resolveContentPage(slug, locale);
    const doc = resolved.outcome === "markdown" ? resolved.doc : undefined;
    const origin = siteUrl();
    const url = localeUrl(path, locale, origin);
    if (resolved.outcome === "cms") {
      const { values } = await contentValues(locale);
      const view = resolved.view;
      const title = (view.seoTitle && fillText(view.seoTitle, values)) || view.title;
      const description = view.seoDescription ? fillText(view.seoDescription, values) : undefined;
      const other = locale === "en" ? "bn" : "en";
      const alt = await resolveContentPage(slug, other);
      return {
        title: fitTitle([title], site.name).title,
        ...(description ? { description } : {}),
        alternates: await siteAlternates(
          path,
          locale,
          origin,
          alt.outcome === "cms" ? routing.locales : [locale],
        ),
        ...socialMetadata({ locale, title, description, url, siteName: site.name }),
      };
    }
    if (!doc && slug === "track-order") {
      // No Markdown for this locale: the page is the lookup form alone, in every locale (#710).
      const t = await getTranslations({ locale, namespace: "track" });
      const title = t("title");
      const description = t("description");
      return {
        title,
        description,
        alternates: await siteAlternates(path, locale, origin, routing.locales),
        ...socialMetadata({ title, description, url, siteName: site.name, locale }),
      };
    }
    if (!doc) return {};
    const { values } = await contentValues(locale);
    const title = (doc.seoTitle && fillText(doc.seoTitle, values)) || doc.title;
    const description = doc.seoDescription && fillText(doc.seoDescription, values);
    return {
      // The layout template adds the shop's display name, as on every other page, while it fits.
      title: fitTitle([title], site.name).title,
      ...(description ? { description } : {}),
      // hreflang only between approved (indexable) versions, as in the sitemap; none on a draft.
      alternates: await siteAlternates(
        path,
        locale,
        origin,
        contentIndexable(doc)
          ? routing.locales.filter((l) => contentIndexable(getContentDoc(slug, l)))
          : [],
      ),
      ...socialMetadata({
        locale,
        title,
        description,
        url,
        image: doc.ogImage,
        siteName: site.name,
      }),
      // Unapproved text (#671) stays out of search results (same rule as the sitemap).
      ...(contentIndexable(doc) ? {} : { robots: { index: false, follow: true } }),
    };
  }

  async function ContentRoutePage({ params }: Props) {
    const locale = (await params).locale as Locale;
    const resolved = await resolve(slug, locale);
    if (resolved.outcome === "redirect-en") permanentRedirect(localePath(path, "en"));
    if (resolved.outcome === "not-found") notFound();
    const doc = resolved.outcome === "markdown" ? resolved.doc : undefined;
    const cms = resolved.outcome === "cms" ? resolved.view : undefined;
    setRequestLocale(locale);
    const hidden = await unpublishedPages();
    const [{ values, settings }, t, messages] = await Promise.all([
      contentValues(locale),
      getTranslations({ locale, namespace: "content" }),
      getMessages({ locale }),
    ]);
    // FAQ (#527): `##` topics and `###` questions. A published CMS FAQ keeps that body.
    const faqDoc =
      cms?.pageType === "faq" ? { title: cms.title, status: "approved", body: cms.body } : doc;
    const faq =
      (slug === "faq" || cms?.pageType === "faq") && faqDoc?.body
        ? renderFaq(faqDoc, values, hidden)
        : undefined;
    // Policy template (252:59655): caption, "In short", then numbered sections.
    const policy = doc && !faq ? splitPolicy(doc.body) : undefined;
    const summaryItems = cms?.inShort
      ? cms.inShort.items.flatMap((line) => {
          const filled = fillText(line, values);
          return filled ? [filled] : [];
        })
      : (policy?.summary ?? []).flatMap((line) => {
          const filled = fillText(line, values);
          return filled ? [filled] : [];
        });
    const summaryTitle = cms?.inShort?.title || policy?.summaryTitle;
    const updatedLine = cms?.updatedLine || policy?.updated;
    const sectionMd =
      cms && !faq
        ? [
            cms.body,
            ...cms.sections.map(
              (section, index) => `## ${index + 1}. ${section.heading}\n\n${section.body}`,
            ),
          ]
            .filter(Boolean)
            .join("\n\n")
        : policy
          ? numberPolicySections(policy.body)
          : "";
    const showPolicy = !faq && (!!(updatedLine || summaryItems.length) || !!cms?.sections.length);
    const title = cms?.title ?? doc?.title ?? "";
    const navSlugs =
      cms?.pageType === "policy" || infoPage(slug)?.pageType === "policy"
        ? POLICY_SLUGS
        : (Object.keys(contentPaths) as string[]);
    const pages = await contentNav(locale, navSlugs);

    return (
      <main id="main" className="mx-auto flex max-w-page items-start gap-10 px-gutter pt-5 pb-20">
        {slug === "contact" && settings ? (
          <script
            type="application/ld+json"
            // JSON.stringify output with "<" escaped cannot close the script element.
            dangerouslySetInnerHTML={{
              __html: JSON.stringify(
                localBusiness(settings, localeUrl(path, locale, siteUrl()), site.name, locale),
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
          {title ? (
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
                  {/* Markdown from the client file or the CMS; setting values are escaped when filled. */}
                  <div
                    className="flex flex-col gap-4"
                    dangerouslySetInnerHTML={{ __html: faq.introHtml }}
                  />
                  <FaqList groups={faq.groups} />
                </>
              ) : showPolicy ? (
                <>
                  <div className="flex flex-col gap-2">
                    <h1 className="text-h1 text-fg-primary">{title}</h1>
                    {updatedLine ? (
                      <p data-testid="last-updated" className="text-caption text-fg-muted">
                        {fillText(updatedLine, values) ?? updatedLine}
                      </p>
                    ) : null}
                  </div>
                  {summaryItems.length > 0 && summaryTitle ? (
                    <section
                      data-testid="in-short"
                      className="rounded-card bg-brand-primary-soft p-summary"
                    >
                      <h2 className="text-body font-semibold text-fg-primary">{summaryTitle}</h2>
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
                  {sectionMd ? (
                    <div
                      className={cx(prose, "flex-1")}
                      // Markdown from the client file or the CMS; setting values are escaped when filled.
                      dangerouslySetInnerHTML={{
                        __html: renderContent(
                          { title, status: "approved", body: sectionMd },
                          values,
                          hidden,
                        ),
                      }}
                    />
                  ) : null}
                </>
              ) : (
                <div
                  className="flex flex-col gap-4"
                  dangerouslySetInnerHTML={{
                    __html: renderContent(
                      {
                        title,
                        status: doc?.status ?? "approved",
                        body: cms?.body || doc?.body || "",
                      },
                      values,
                      hidden,
                    ),
                  }}
                />
              )}
            </article>
          ) : null}
          {slug === "contact" ? (
            <section className="rounded-card border border-line-default bg-surface-card p-5 md:p-10">
              <NextIntlClientProvider
                messages={{ contact: messages.contact, turnstile: messages.turnstile }}
              >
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
