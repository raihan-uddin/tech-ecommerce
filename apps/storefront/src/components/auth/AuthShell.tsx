import type { LoginStyle } from "@technova/clients/settings";
import { Badge, Breadcrumb, cx } from "@technova/ui";
import { IconCheck } from "@technova/ui/icons";
import type { Locale } from "next-intl";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import Image from "next/image";
import type { ReactNode } from "react";
import { href } from "../../lib/catalog/categories.ts";
import { getPanelPhotos } from "../../lib/data/auth-panel.ts";
import { getBusinessSettings, getStorefrontSettings, ownL10n } from "../../lib/data/settings.ts";
import { site } from "../../lib/site.ts";
import { currentTheme } from "../../lib/theme-preview.ts";

/**
 * Sign-in page frame, in the login style the shop picked in Theme & layout (issue 363):
 * - C · In-site (F-21c 252:47619 / F-22c 252:48073 / F-24c 252:48953, the default): the form card,
 *   then the dark panel with product photos. At the desktop frame the card is 656 and the panel
 *   520, with a 24 px gap (1200 altogether).
 * - A · Classic (21a 121:16309): the dark brand panel first (title and a checklist), the form card
 *   beside it.
 * - B · Modern split (21 20:6810): a large photo panel first (the shop's panel image, else the
 *   product photos) with the title over it, and the form without a card beside it.
 * A and B are drawn as full-screen pages; here they keep the site header and footer, like C,
 * because every account page shares the site layout. Below xl the panel hides, because the two
 * columns do not fit a 1024 viewport; phones drop the card chrome (M13 / M15). The site header
 * already shows the logo, so these pages do not draw a second one. The panel has no links, so
 * placing it first on screen does not change the reading or focus order.
 */
/** The published login style, or the admin's draft while previewing (issue 358). */
async function loginStyle(): Promise<LoginStyle> {
  return (await currentTheme((await getStorefrontSettings())?.theme)).login;
}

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
  const [t, tCommon, tCategory, messages, settings, style, panelPhotos] = await Promise.all([
    getTranslations({ locale, namespace: "auth" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "category" }),
    getMessages({ locale }),
    getBusinessSettings(),
    loginStyle(),
    // The shop's own panel image (client.json `auth.panelImage`) replaces the product photos.
    site.authPanelImage ? [] : getPanelPhotos(),
  ]);
  // Style A draws no photos.
  const photos = style === "a" ? [] : panelPhotos;
  // The client's own tagline when it has one; otherwise a neutral line (no shop's claims here).
  const panelTitle = ownL10n(settings?.tagline, locale) ?? t("panelTitle");
  const card = style !== "b";
  return (
    <main
      id="main"
      data-login-style={style}
      className="mx-auto flex w-full max-w-page flex-col gap-5 px-5 pt-7 pb-18 lg:px-gutter"
    >
      <Breadcrumb
        label={tCategory("breadcrumb")}
        items={[{ label: tCommon("home"), href: href("/", locale) }, { label: crumb }]}
      />
      <div className="flex flex-col gap-6 xl:flex-row xl:items-stretch">
        <section
          className={cx(
            "flex w-full flex-col gap-5 max-lg:border-0 max-lg:bg-transparent max-lg:p-0 max-lg:shadow-none",
            card &&
              "lg:rounded-auth lg:border lg:border-line-default lg:bg-surface-card lg:px-16 lg:pt-10 lg:pb-12 lg:shadow-dropdown",
            style === "c" && "xl:w-auth-card xl:shrink-0",
            style === "a" && "xl:min-w-0 xl:flex-1 xl:justify-center",
            style === "b" &&
              "xl:w-auth-panel xl:shrink-0 xl:justify-center lg:rounded-panel lg:bg-surface-card lg:px-12 lg:py-10",
          )}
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
        {style === "a" ? (
          <aside
            data-testid="auth-panel"
            className="hidden w-auth-panel shrink-0 flex-col justify-center gap-6 rounded-panel bg-surface-dark p-12 text-fg-inverse xl:order-first xl:flex"
          >
            <h2 className="text-h1 text-fg-inverse">{panelTitle}</h2>
            <ul className="flex flex-col gap-3">
              {(["panelCheckout", "panelOrders", "panelSecure"] as const).map((k) => (
                <li key={k} className="flex items-center gap-3 text-body-lg">
                  <IconCheck size={18} className="shrink-0 text-fg-inverse" />
                  {t(k)}
                </li>
              ))}
            </ul>
          </aside>
        ) : (
          <aside
            data-testid="auth-panel"
            className={cx(
              "relative isolate hidden shrink-0 flex-col justify-end gap-6 overflow-hidden rounded-panel bg-surface-dark p-8 text-fg-inverse xl:flex",
              style === "b" ? "xl:order-first xl:min-w-0 xl:flex-1 xl:p-12" : "w-auth-panel",
            )}
          >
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
                  sizes={style === "b" ? "700px" : "520px"}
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
            {style === "b" ? (
              <>
                <h2 className="text-h1 text-fg-inverse">{panelTitle}</h2>
                <p className="text-body-lg text-fg-inverse-muted">{t("panelCheckout")}</p>
              </>
            ) : (
              <>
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
              </>
            )}
          </aside>
        )}
      </div>
    </main>
  );
}
