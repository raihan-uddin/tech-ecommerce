import type { Metadata } from "next";
import { NextIntlClientProvider, type Locale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { redirect } from "next/navigation";
import { AccountShell } from "../../../../../../components/account/AccountShell.tsx";
import { ReturnRequestForm } from "../../../../../../components/account/ReturnRequestForm.tsx";
import { localePath } from "../../../../../../i18n/alternates.ts";
import { getOrderDetail, requireCustomer } from "../../../../../../lib/account.ts";
import { requestReturn } from "../../../../../../lib/actions/account.ts";
import { backendClientHeaders } from "../../../../../../lib/backend-headers.ts";
import { href } from "../../../../../../lib/catalog/categories.ts";
import { hasContentPage } from "../../../../../../lib/content.ts";
import { getReturnInfo } from "../../../../../../lib/order-return.ts";
import { routes } from "../../../../../../lib/routes.ts";

// Request a return /account/orders/:id/return (issue 230): the form for the customer's own
// delivered order while the return window is open. Anything else (not delivered, window over,
// already requested) goes back to the order page, which says why. Someone else's order is a 404.
// The form's Figma frame (M23 136:846) was not available: design check pending (issue 1609).

type Props = PageProps<"/[locale]/account/orders/[id]/return">;

const link =
  "rounded-xs font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "returnRequest" });
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function ReturnRequestPage({ params }: Props) {
  const { locale: rawLocale, id } = await params;
  const locale = rawLocale as Locale;
  setRequestLocale(locale);
  const orderPath = `${routes.accountOrders}/${id}`;
  const path = `${orderPath}/return`;
  const customer = await requireCustomer(locale, path);
  // The ownership check first (a 404 for anyone else's order), then what may be returned.
  const { tracking } = await getOrderDetail(locale, path, id);
  const info = await getReturnInfo(id, await backendClientHeaders());
  if (!info?.eligible) redirect(localePath(orderPath, locale));
  const [t, tAccount, messages] = await Promise.all([
    getTranslations({ locale, namespace: "returnRequest" }),
    getTranslations({ locale, namespace: "account" }),
    getMessages({ locale }),
  ]);
  const number = String(tracking.display_id);
  const orderHref = href(orderPath, locale);

  return (
    <AccountShell
      locale={locale}
      customer={customer}
      active="orders"
      crumbs={[
        { label: tAccount("orders"), href: href(routes.accountOrders, locale) },
        { label: tAccount("orderNumber", { number }), href: orderHref },
        { label: t("title") },
      ]}
    >
      <header className="flex flex-col gap-1">
        <h1 className="text-h1 text-fg-primary">{t("title")}</h1>
        <p className="text-body text-fg-secondary">{t("intro", { number })}</p>
        {hasContentPage("returns", locale) ? (
          <p className="text-body">
            <a href={href(routes.returns, locale)} className={link}>
              {t("policy")}
            </a>
          </p>
        ) : null}
      </header>
      <section className="rounded-card border border-line-default bg-surface-card p-6">
        <NextIntlClientProvider messages={{ returnRequest: messages.returnRequest }}>
          <ReturnRequestForm
            locale={locale === "bn" ? "bn" : "en"}
            items={info.items}
            reasons={info.reasons.map((r) => ({
              id: r.id,
              label: (locale === "bn" && r.label.bn) || r.label.en,
            }))}
            backHref={orderHref}
            request={requestReturn.bind(null, id)}
          />
        </NextIntlClientProvider>
      </section>
    </AccountShell>
  );
}
