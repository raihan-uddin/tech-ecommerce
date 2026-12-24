import { Breadcrumb, cx } from "@technova/ui";
import { IconCalendar, IconMail, IconMapPin, IconPhone, type IconProps } from "@technova/ui/icons";
import { NextIntlClientProvider, type Locale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { notFound, permanentRedirect } from "next/navigation";
import type { ComponentType, ReactNode } from "react";
import { ContactForm } from "../../../components/content/ContactForm.tsx";
import { contentRoute, prose } from "../../../components/content/ContentPage.tsx";
import { localePath, localeUrl } from "../../../i18n/alternates.ts";
import { asContentDoc } from "../../../lib/cms/page-source.ts";
import { fillText, withoutTitle } from "../../../lib/content-doc.ts";
import { contentValues, renderContent } from "../../../lib/content.ts";
import { contentNav, resolveContentPage, unpublishedPages } from "../../../lib/data/cms-pages.ts";
import { routes } from "../../../lib/routes.ts";
import { site, siteUrl } from "../../../lib/site.ts";
import { localBusiness } from "../../../lib/structured-data.ts";

// Contact (252:58318). The form stays the existing message form. Phone, email, address and
// hours come from settings. Under the Figma cards the client's contact Markdown is printed in
// full (other phone numbers, "About an order", the business details the law wants visible).
// WhatsApp and the outlet list are not on this page. A published CMS page supplies the
// text under the cards; a draft is a 404 (issue 530).

export const revalidate = 600;

const { generateMetadata } = contentRoute("contact");

export { generateMetadata };

type IconType = ComponentType<IconProps>;

function InfoCard({
  icon: Icon,
  title,
  children,
}: {
  icon: IconType;
  title: string;
  children: ReactNode;
}) {
  return (
    <article className="flex gap-3 rounded-card border border-line-default bg-surface-card p-4">
      <span className="flex size-tile shrink-0 items-center justify-center rounded-lg bg-brand-primary-soft text-brand-primary">
        <Icon size={20} />
      </span>
      <div className="flex min-w-0 flex-col gap-1">
        <h2 className="text-body font-semibold text-fg-primary">{title}</h2>
        <div className="text-body text-fg-secondary">{children}</div>
      </div>
    </article>
  );
}

export default async function ContactPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = (await params).locale as Locale;
  const resolved = await resolveContentPage("contact", locale);
  if (resolved.outcome === "redirect-en") permanentRedirect(localePath(routes.contact, "en"));
  const doc = asContentDoc(resolved);
  if (!doc) notFound();
  setRequestLocale(locale);
  const hidden = await unpublishedPages();
  const [{ values, settings }, t, tCommon, tFooter, tCategory, messages] = await Promise.all([
    contentValues(locale),
    getTranslations({ locale, namespace: "contact" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "footer" }),
    getTranslations({ locale, namespace: "category" }),
    getMessages({ locale }),
  ]);
  const hotline = values["contact.hotline"];
  const email = values["contact.email"];
  const address = values["address.full"];
  const hours = values.hours;
  const map = values["address.mapUrl"];
  const blurb = doc.seoDescription ? fillText(doc.seoDescription, values) : undefined;
  const tel = hotline ? `tel:${hotline.replace(/[^\d+]/g, "")}` : undefined;

  return (
    <main id="main" className="mx-auto flex w-full max-w-page flex-col gap-6 px-gutter pt-6 pb-16">
      {settings ? (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(
              localBusiness(
                settings,
                localeUrl(routes.contact, locale, siteUrl()),
                site.name,
                locale,
              ),
            ).replace(/</g, "\\u003c"),
          }}
        />
      ) : null}
      <Breadcrumb
        label={tCategory("breadcrumb")}
        items={[
          { label: tCommon("home"), href: localePath(routes.home, locale) },
          ...((await contentNav(locale, ["help"])).length
            ? [{ label: tFooter("help"), href: localePath(routes.help, locale) }]
            : []),
          { label: tFooter("contact") },
        ]}
      />
      <header className="flex flex-col gap-2">
        <h1 className="text-display text-fg-primary">{t("pageTitle")}</h1>
        {blurb ? <p className="max-w-3xl text-body-lg text-fg-secondary">{blurb}</p> : null}
      </header>
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <section
          data-testid="contact-form-card"
          className="w-full rounded-card border border-line-default bg-surface-card p-5 md:p-8 lg:max-w-contact-form lg:min-w-0 lg:flex-1"
        >
          <NextIntlClientProvider
            messages={{ contact: messages.contact, turnstile: messages.turnstile }}
          >
            <ContactForm hotline={hotline} />
          </NextIntlClientProvider>
        </section>
        <div
          data-testid="contact-aside"
          className="flex w-full flex-col gap-4 lg:w-contact-aside lg:shrink-0"
        >
          {hotline && tel ? (
            <InfoCard icon={IconPhone} title={tFooter("phone")}>
              <a href={tel} className="tap-target text-fg-primary underline">
                {hotline}
              </a>
            </InfoCard>
          ) : null}
          {email ? (
            <InfoCard icon={IconMail} title={tFooter("email")}>
              <a
                href={`mailto:${email}`}
                className="tap-target break-all text-fg-primary underline"
              >
                {email}
              </a>
            </InfoCard>
          ) : null}
          {address ? (
            <InfoCard icon={IconMapPin} title={tFooter("address")}>
              <p>{address}</p>
              {map ? (
                <a href={map} className="tap-target text-brand-primary-text underline">
                  {tFooter("directions")}
                </a>
              ) : null}
            </InfoCard>
          ) : null}
          {hours ? (
            <InfoCard icon={IconCalendar} title={tFooter("hours")}>
              <p>{hours}</p>
            </InfoCard>
          ) : null}
        </div>
      </div>
      <section
        data-testid="contact-details"
        aria-label={t("details")}
        className={cx(
          prose,
          // The email and the map link stand on their own line: 44 px to tap.
          "rounded-card border border-line-default bg-surface-card p-5 md:p-8 [&_a]:tap-target",
        )}
        // Our own Markdown (repo); setting values are escaped when filled (lib/content-doc.ts).
        dangerouslySetInnerHTML={{
          __html: renderContent({ ...doc, body: withoutTitle(doc.body) }, values, hidden),
        }}
      />
    </main>
  );
}
