import { Badge, Breadcrumb } from "@technova/ui";
import { IconCheck } from "@technova/ui/icons";
import type { Locale } from "next-intl";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import Image from "next/image";
import type { ReactNode } from "react";
import { href } from "../../lib/catalog/categories.ts";
import { getPanelPhotos } from "../../lib/data/auth-panel.ts";
import { getBusinessSettings, ownL10n } from "../../lib/data/settings.ts";
import { site } from "../../lib/site.ts";

/**
 * Sign-in page frame, login style C (F-21c 252:47619 / F-22c 252:48073 / F-24c 252:48953).
 * At the desktop frame the card is 656 and the panel 520, with a 24 px gap (1200 altogether).
 * Below xl the panel hides, because 656 + 520 does not fit a 1024 viewport. Phones drop the card
 * chrome (M13 / M15). The site header already shows the logo, so these pages do not draw a second one.
 */
export async function AuthShell({
  locale,
  crumb,
  heading,
  intro,
  badge,
  aside,
  back,
  children,
}: {
  locale: Locale;
  crumb: string;
  /** Small chip above the heading, e.g. "Welcome back" (F-21c). */
  badge?: string;
  heading: string;
  intro: string;
  /** Top-right on the desktop card; under the form below xl. */
  aside: ReactNode;
  /** Link above the heading, e.g. the forgot-password page's "Back to login". */
  back?: ReactNode;
  children: ReactNode;
}) {
  const [t, tCommon, tCategory, messages, settings, photos] = await Promise.all([
    getTranslations({ locale, namespace: "auth" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "category" }),
    getMessages({ locale }),
    getBusinessSettings(),
    // The shop's own panel image (client.json `auth.panelImage`) replaces the product photos.
    site.authPanelImage ? [] : getPanelPhotos(),
  ]);
  // The client's own tagline when it has one; otherwise a neutral line (no shop's claims here).
  const panelTitle = ownL10n(settings?.tagline, locale) ?? t("panelTitle");
  return (
    <main
      id="main"
      className="mx-auto flex w-full max-w-page flex-col gap-5 px-5 pt-7 pb-18 lg:px-gutter"
    >
      <Breadcrumb
        label={tCategory("breadcrumb")}
        items={[{ label: tCommon("home"), href: href("/", locale) }, { label: crumb }]}
      />
      <div className="flex flex-col gap-6 xl:flex-row xl:items-stretch">
        <section
          className={
            "flex w-full flex-col gap-5 max-lg:border-0 max-lg:bg-transparent max-lg:p-0 max-lg:shadow-none " +
            "lg:rounded-auth lg:border lg:border-line-default lg:bg-surface-card lg:px-16 lg:pt-10 lg:pb-12 lg:shadow-dropdown " +
            "xl:w-auth-card xl:shrink-0"
          }
        >
          <p className="order-last text-body text-fg-secondary xl:order-first xl:self-end">
            {aside}
          </p>
          {back ? <div className="mx-auto w-full max-w-auth">{back}</div> : null}
          <div className="mx-auto flex w-full max-w-auth flex-col gap-5">
            <header className="flex flex-col items-start gap-2">
              {badge ? <Badge className="rounded-full px-3 py-1.5">{badge}</Badge> : null}
              <h1 className="text-h2 text-fg-primary lg:text-auth">{heading}</h1>
              <p className="text-body-lg text-fg-secondary">{intro}</p>
            </header>
            <NextIntlClientProvider
              messages={{ auth: messages.auth, turnstile: messages.turnstile }}
            >
              {children}
            </NextIntlClientProvider>
          </div>
        </section>
        <aside className="relative isolate hidden w-auth-panel shrink-0 flex-col justify-end gap-6 overflow-hidden rounded-panel bg-surface-dark p-8 text-fg-inverse xl:flex">
          {site.authPanelImage ? (
            // The shop's panel image fills the panel from the top; its own bottom fades to
            // near-black under the text, and this shade makes sure of it. Decorative and lazy:
            // the form stays the page's largest paint.
            <div
              aria-hidden="true"
              data-testid="auth-panel-image"
              className="absolute inset-0 -z-10"
            >
              <Image
                src={site.authPanelImage}
                alt=""
                fill
                sizes="520px"
                loading="lazy"
                className="object-cover object-top"
              />
              <span className="absolute inset-0 bg-linear-to-t from-surface-dark via-surface-dark/60 via-45% to-transparent" />
            </div>
          ) : null}
          {/* Real product photos from the shop (lib/catalog/auth-panel.ts), above the text. The
              panel shows from xl only, like the grid; decorative and lazy, so the form stays the
              page's largest paint. None when the catalogue cannot be read. */}
          {photos.length ? (
            <ul
              aria-hidden
              data-testid="auth-panel-photos"
              className="mb-auto grid grid-cols-4 gap-3"
            >
              {photos.map((src) => (
                <li
                  key={src}
                  className="flex aspect-square items-center justify-center rounded-card bg-surface-card p-2"
                >
                  <Image
                    src={src}
                    alt=""
                    width={208}
                    height={208}
                    sizes="104px"
                    loading="lazy"
                    unoptimized={src.endsWith(".svg")}
                    className="size-full object-contain"
                  />
                </li>
              ))}
            </ul>
          ) : null}
          <h2 className="text-lead">{panelTitle}</h2>
          <ul className="flex flex-col gap-3">
            {(["panelCheckout", "panelOrders"] as const).map((k) => (
              <li
                key={k}
                className="flex items-center gap-3 rounded-card border border-fg-inverse/20 bg-surface-dark-2 p-4 text-body-lg"
              >
                <IconCheck size={20} className="shrink-0" />
                {t(k)}
              </li>
            ))}
          </ul>
          <p className="flex items-center gap-2 text-body text-fg-inverse-muted">
            <IconCheck size={16} className="shrink-0" />
            {t("panelSecure")}
          </p>
        </aside>
      </div>
    </main>
  );
}
