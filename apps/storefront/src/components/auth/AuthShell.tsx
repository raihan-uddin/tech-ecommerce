import { Badge, Breadcrumb } from "@technova/ui";
import { IconCheck } from "@technova/ui/icons";
import type { Locale } from "next-intl";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { href } from "../../lib/catalog/categories.ts";

/**
 * Sign-in page frame, login style C "in-site" (F-21c / F-22c / F-24c): breadcrumb, the form card
 * and a side panel from lg up; one column on phones (M13 / M15). Gives the forms their strings.
 */
export async function AuthShell({
  locale,
  crumb,
  heading,
  intro,
  badge,
  aside,
  children,
}: {
  locale: Locale;
  crumb: string;
  /** Small chip above the heading, e.g. "Welcome back" (F-21c). */
  badge?: string;
  heading: string;
  intro: string;
  /** Top-right line, e.g. "New here? Create an account". */
  aside: ReactNode;
  children: ReactNode;
}) {
  const [t, tCommon, tCategory, messages] = await Promise.all([
    getTranslations({ locale, namespace: "auth" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "category" }),
    getMessages({ locale }),
  ]);
  return (
    <main id="main" className="mx-auto flex max-w-page flex-col gap-5 px-gutter py-5">
      <Breadcrumb
        label={tCategory("breadcrumb")}
        items={[{ label: tCommon("home"), href: href("/", locale) }, { label: crumb }]}
      />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="flex flex-col gap-5 rounded-card border border-line-default bg-surface-card p-5 md:p-10">
          <p className="self-end text-body text-fg-secondary">{aside}</p>
          <header className="flex flex-col items-start gap-2">
            {badge ? <Badge className="rounded-full px-3 py-1.5">{badge}</Badge> : null}
            <h1 className="text-h1 text-fg-primary">{heading}</h1>
            <p className="text-body text-fg-secondary">{intro}</p>
          </header>
          <NextIntlClientProvider messages={{ auth: messages.auth }}>
            {children}
          </NextIntlClientProvider>
        </section>
        <aside className="hidden flex-col justify-center gap-4 rounded-card bg-brand-primary-soft p-10 lg:flex">
          <h2 className="text-h2 text-brand-primary-text">{t("panelTitle")}</h2>
          <ul className="flex flex-col gap-3 text-body-lg text-fg-primary">
            {(["panelCheckout", "panelOrders", "panelSecure"] as const).map((k) => (
              <li key={k} className="flex items-center gap-2.5">
                <IconCheck size={20} className="shrink-0 text-brand-primary-text" />
                {t(k)}
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </main>
  );
}
