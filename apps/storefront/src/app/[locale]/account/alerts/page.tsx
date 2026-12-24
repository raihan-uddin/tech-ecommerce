import { ButtonLink, cx, EmptyState, formatDate, formatPrice, StockBadge } from "@technova/ui";
import { IconBell } from "@technova/ui/icons";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { NextIntlClientProvider, type AbstractIntlMessages, type Locale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { AccountShell } from "../../../../components/account/AccountShell.tsx";
import { AlertCancelButton } from "../../../../components/account/AlertCancelButton.tsx";
import { ConfirmEmailNotice } from "../../../../components/account/ConfirmEmailNotice.tsx";
import { FocusedStatus } from "../../../../components/account/FocusedStatus.tsx";
import { CartThumb } from "../../../../components/cart/CartThumb.tsx";
import { CardAdd } from "../../../../components/listing/CardAdd.tsx";
import { listAlerts, requireCustomer } from "../../../../lib/account.ts";
import { withQuery } from "../../../../lib/auth.ts";
import { getStorefrontSettings } from "../../../../lib/data/settings.ts";
import { demandFlags } from "../../../../lib/demand.ts";
import { href } from "../../../../lib/catalog/categories.ts";
import { toCardProduct } from "../../../../lib/catalog/products.ts";
import { getProductsByIds } from "../../../../lib/data/products.ts";
import { routes } from "../../../../lib/routes.ts";

// Reads the request (cookies or query), so it is never cached; see lib/static-params.ts (issue 1098).
export const dynamic = "force-dynamic";

// Alerts /account/alerts (issues 925 and 905; F-31 252:52886, phones M24 136:902): the "Notify
// me" and price alert sign-ups the customer made while signed in, with their state, and a way
// to cancel a waiting one. Both are sent by email: Figma's launch and package alerts, the
// SMS / Email / Push switches and the "312 others" count have nothing behind them and are left out.

type Props = PageProps<"/[locale]/account/alerts">;

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "account" });
  return { title: t("alerts"), robots: { index: false, follow: false } };
}

export default async function AlertsPage({ params, searchParams }: Props) {
  const locale = (await params).locale as Locale;
  const sp = await searchParams;
  const removed = sp.removed !== undefined;
  setRequestLocale(locale);
  // Notify me off (Business & legal → Stock, #1430): the page is closed; the alerts are kept.
  if (!demandFlags((await getStorefrontSettings())?.demand).notify) notFound();
  const here = withQuery(routes.accountAlerts, sp);
  const customer = await requireCustomer(locale, here);
  const [t, tProduct, tCart, messages, alerts] = await Promise.all([
    getTranslations({ locale, namespace: "account" }),
    getTranslations({ locale, namespace: "product" }),
    getTranslations({ locale, namespace: "cart" }),
    getMessages({ locale }),
    listAlerts(locale, here),
  ]);
  const productIds = [
    ...new Set(alerts.map((a) => a.product_id).filter((id): id is string => !!id)),
  ];
  const liveProducts = new Map(
    (await getProductsByIds(productIds)).map((p) => {
      const card = toCardProduct(p);
      return [card.id, card] as const;
    }),
  );

  return (
    <AccountShell locale={locale} customer={customer} active="alerts" alerts={alerts}>
      <header className="flex flex-col gap-1 max-md:gap-3">
        <h1 className="text-h1 text-fg-primary">{t("alerts")}</h1>
        {/* Phones (M24): the note is a soft banner. */}
        <p className="text-body text-fg-secondary max-md:rounded-card max-md:bg-brand-primary-soft max-md:p-3 max-md:text-body-sm max-md:text-fg-primary">
          {t("alertsIntro")}
        </p>
      </header>

      <ConfirmEmailNotice locale={locale} path={routes.accountAlerts} />

      {removed ? (
        <FocusedStatus
          className={cx("self-start rounded-xs text-body font-medium text-fg-primary", focus)}
        >
          {t("alertRemoved")}
        </FocusedStatus>
      ) : null}

      {alerts.length ? (
        <NextIntlClientProvider messages={{ cart: messages.cart as AbstractIntlMessages }}>
          <ul className="flex flex-col gap-5 max-md:gap-3">
            {alerts.map((a) => {
              const name = a.product?.title ?? t("alertGone");
              const waiting = a.status === "active";
              const price = a.kind === "price";
              const live = a.product_id ? liveProducts.get(a.product_id) : undefined;
              const backInStock =
                !price && !!live && live.stock !== undefined && live.stock !== "out_of_stock";
              const liveStockLabel = live?.stock
                ? live.stock === "out_of_stock"
                  ? tProduct("outOfStock")
                  : live.stock === "low_stock"
                    ? live.quantity !== undefined
                      ? tProduct("lowStock", { count: live.quantity })
                      : tProduct("lowStockShort")
                    : backInStock
                      ? t("alertBack")
                      : tProduct("inStock")
                : null;
              const canBuy = backInStock && live.price !== null;
              return (
                <li
                  key={a.id}
                  data-testid="alert-row"
                  className="flex flex-wrap items-center gap-4 rounded-card border border-line-default bg-surface-card p-4 max-md:gap-2.5 max-md:rounded-card-phone max-md:p-3.5"
                >
                  {/* 56 with radius 8 on desktop (F-31); 52 with radius 10 on phones (M24). */}
                  <CartThumb
                    src={a.product?.thumbnail ?? undefined}
                    size={56}
                    card
                    className="max-md:size-13 max-md:rounded-lg"
                  />
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      {a.product ? (
                        <a
                          href={href(`/${a.product.handle}`, locale)}
                          className={cx(
                            "rounded-xs text-body font-semibold text-fg-primary hover:underline",
                            focus,
                          )}
                        >
                          {name}
                        </a>
                      ) : (
                        <span className="text-body font-semibold text-fg-secondary">{name}</span>
                      )}
                      <span className="rounded-badge bg-brand-primary-soft px-2 py-0.75 text-caption font-semibold text-brand-primary-text max-md:hidden">
                        {price ? t("priceAlertKind") : t("alertKind")}
                      </span>
                    </p>
                    <p className="text-caption text-fg-secondary">
                      {price
                        ? t("priceAlertNote", { price: formatPrice(a.target_amount ?? 0) })
                        : t("alertNote")}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      {live?.stock && liveStockLabel ? (
                        <StockBadge state={live.stock}>{liveStockLabel}</StockBadge>
                      ) : null}
                      <p className="text-caption text-fg-muted">
                        {t("alertAddedOn", { date: formatDate(a.created_at, locale) })}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 max-md:ml-auto">
                    <p
                      data-testid="alert-status"
                      className={cx(
                        "shrink-0 text-body font-medium max-md:max-w-32 max-md:rounded-full max-md:px-2.5 max-md:py-1.25 max-md:text-center max-md:text-micro max-md:font-semibold",
                        waiting && !backInStock
                          ? "text-fg-secondary max-md:bg-surface-page"
                          : "text-status-success-text max-md:bg-status-success-soft",
                      )}
                    >
                      {waiting && !backInStock ? (
                        t("alertWaiting")
                      ) : a.status === "notified" && a.notified_at ? (
                        <>
                          {/* The phone pill (M24) stays one line: the date shows from tablets up. */}
                          <span className="md:hidden">
                            {price ? t("priceAlertDone") : t("alertBack")}
                          </span>
                          <span className="max-md:hidden">
                            {t(price ? "priceAlertEmailed" : "alertEmailed", {
                              date: formatDate(a.notified_at, locale),
                            })}
                          </span>
                        </>
                      ) : price ? (
                        t("priceAlertDone")
                      ) : (
                        t("alertBack")
                      )}
                    </p>
                    {canBuy ? (
                      <div className="shrink-0">
                        {!live.hasOptions ? (
                          <CardAdd
                            productId={live.id}
                            variantId={a.variant_id ?? live.variantId}
                            quantity={live.minQuantity}
                            label={tProduct("addToCart")}
                            shortLabel={tProduct("add")}
                            ariaLabel={tProduct("addToCartFor", { title: name })}
                            errorLabel={tProduct("addError")}
                            stockLabel={tCart("stock")}
                            addedLabel={tCart("added")}
                          />
                        ) : (
                          <ButtonLink
                            href={href(live.path, locale)}
                            aria-label={tProduct("chooseOptionsFor", { title: name })}
                            className="tap-target max-md:min-h-10!"
                          >
                            {tProduct("chooseOptions")}
                          </ButtonLink>
                        )}
                      </div>
                    ) : null}
                    {waiting ? (
                      <AlertCancelButton
                        id={a.id}
                        kind={a.kind}
                        locale={locale}
                        removeLabel={t("alertRemoveFor", { product: name })}
                        confirmPrompt={t("alertCancelConfirm")}
                        yesLabel={t("alertCancelYes")}
                        noLabel={t("alertCancelNo")}
                      />
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </NextIntlClientProvider>
      ) : (
        <EmptyState
          className="rounded-card border border-line-default bg-surface-card"
          icon={<IconBell size={24} />}
          title={t("noAlertsTitle")}
          description={t("noAlertsText")}
        />
      )}
    </AccountShell>
  );
}
