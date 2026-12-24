import { logoSetFrom } from "@technova/ui";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound, permanentRedirect } from "next/navigation";
import { contentRoute, prose } from "../../../components/content/ContentPage.tsx";
import { localePath } from "../../../i18n/alternates.ts";
import { asContentDoc } from "../../../lib/cms/page-source.ts";
import { withoutTitle } from "../../../lib/content-doc.ts";
import { contentValues, renderContent } from "../../../lib/content.ts";
import { resolveContentPage, unpublishedPages } from "../../../lib/data/cms-pages.ts";
import { ownL10n, pickL10n } from "../../../lib/data/settings.ts";
import { routes } from "../../../lib/routes.ts";
import { site, siteUrl } from "../../../lib/site.ts";
import { organizationJsonLd } from "../../../lib/structured-data.ts";

// About (252:57897). The hero grows with the headline so the line is never clipped. Everything
// shown is the client's: the headline is the tagline from admin settings, the text is the whole
// about Markdown, and the details beside it come from settings. Figma's figures ("1,200+", "6+",
// a rating), its value cards and the careers banner are samples with no source yet, so they are
// left out. A published CMS page supplies the text; a draft is a 404 (issue 530).

export const revalidate = 600;

const { generateMetadata } = contentRoute("about");

export { generateMetadata };

export default async function AboutPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = (await params).locale as Locale;
  const resolved = await resolveContentPage("about", locale);
  if (resolved.outcome === "redirect-en") permanentRedirect(localePath(routes.about, "en"));
  const doc = asContentDoc(resolved);
  if (!doc) notFound();
  setRequestLocale(locale);
  const hidden = await unpublishedPages();
  const [{ values, settings }, t, tFooter] = await Promise.all([
    contentValues(locale),
    getTranslations({ locale, namespace: "aboutPage" }),
    getTranslations({ locale, namespace: "footer" }),
  ]);
  const tagline = ownL10n(settings?.tagline, locale);
  const city =
    settings?.address?.[locale === "bn" ? "bn" : "en"]?.city || settings?.address?.en?.city;
  const origin = siteUrl();
  const orgName = pickL10n(settings?.trading_name, "en") || site.name;

  return (
    <main
      id="main"
      className="mx-auto flex w-full max-w-page flex-col gap-8 px-gutter pt-6 pb-16 md:gap-10 md:pt-8"
    >
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(
            organizationJsonLd({
              name: orgName,
              origin,
              logo: logoSetFrom(site.logos, `${origin}/brand/`, site.logo).light.src,
              settings,
            }),
          ).replace(/</g, "\\u003c"),
        }}
      />
      <section
        data-testid="about-hero"
        className="flex min-h-about-hero flex-col justify-center gap-3 rounded-2xl bg-brand-primary px-6 py-8 text-brand-on-primary md:px-10"
      >
        {tagline ? <p className="text-caption">{doc.title}</p> : null}
        <h1 className="max-w-full text-display break-words">{tagline || doc.title}</h1>
      </section>

      {city ? (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4 lg:gap-6">
          <article className="flex flex-col gap-1 rounded-card border border-line-default bg-surface-card p-5">
            <p className="text-h2 text-fg-primary">{city}</p>
            <p className="text-body text-fg-secondary">{t("showroom")}</p>
          </article>
        </div>
      ) : null}

      <div className="grid gap-8 lg:grid-cols-2 lg:gap-10">
        <article
          data-testid="about-text"
          className={prose}
          // Our own Markdown (repo); setting values are escaped when filled (lib/content-doc.ts).
          dangerouslySetInnerHTML={{
            __html: renderContent({ ...doc, body: withoutTitle(doc.body) }, values, hidden),
          }}
        />
        <dl className="flex flex-col gap-4">
          {[
            [tFooter("address"), values["address.full"]],
            [tFooter("phone"), values["contact.hotline"]],
            [tFooter("hours"), values.hours],
          ].map(([label, value]) =>
            value ? (
              <div key={label} className="flex flex-col gap-1 border-b border-line-default pb-4">
                <dt className="text-caption text-fg-muted">{label}</dt>
                <dd className="text-body text-fg-primary">{value}</dd>
              </div>
            ) : null,
          )}
        </dl>
      </div>
    </main>
  );
}
