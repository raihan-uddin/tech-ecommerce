import { cx, EmptyState, formatDate, formatPrice } from "@technova/ui";
import { IconBell, IconTrash } from "@technova/ui/icons";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AccountShell } from "../../../../components/account/AccountShell.tsx";
import { FocusedStatus } from "../../../../components/account/FocusedStatus.tsx";
import { CartThumb } from "../../../../components/cart/CartThumb.tsx";
import { listAlerts, requireCustomer } from "../../../../lib/account.ts";
import { cancelAlert } from "../../../../lib/actions/account.ts";
import { href } from "../../../../lib/catalog/categories.ts";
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
  const removed = (await searchParams).removed !== undefined;
  setRequestLocale(locale);
  const customer = await requireCustomer(locale, routes.accountAlerts);
  const [t, alerts] = await Promise.all([
    getTranslations({ locale, namespace: "account" }),
    listAlerts(locale, routes.accountAlerts),
  ]);

  return (
    <AccountShell locale={locale} customer={customer} active="alerts" alerts={alerts}>
      <header className="flex flex-col gap-1 max-md:gap-3">
        <h1 className="text-h1 text-fg-primary">{t("alerts")}</h1>
        {/* Phones (M24): the note is a soft banner. */}
        <p className="text-body text-fg-secondary max-md:rounded-card max-md:bg-brand-primary-soft max-md:p-3 max-md:text-body-sm max-md:text-fg-primary">
          {t("alertsIntro")}
        </p>
      </header>

      {removed ? (
        <FocusedStatus
          className={cx("self-start rounded-xs text-body font-medium text-fg-primary", focus)}
        >
          {t("alertRemoved")}
        </FocusedStatus>
      ) : null}

      {alerts.length ? (
        <ul className="flex flex-col gap-5 max-md:gap-3">
          {alerts.map((a) => {
            const name = a.product?.title ?? t("alertGone");
            const waiting = a.status === "active";
            const price = a.kind === "price";
            return (
              <li
                key={a.id}
                data-testid="alert-row"
                className="flex items-center gap-4 rounded-card border border-line-default bg-surface-card p-4 max-md:gap-2.5 max-md:rounded-card-phone max-md:p-3.5"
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
                </div>
                <p
                  data-testid="alert-status"
                  className={cx(
                    "shrink-0 text-body font-medium max-md:max-w-32 max-md:rounded-full max-md:px-2.5 max-md:py-1.25 max-md:text-center max-md:text-micro max-md:font-semibold",
                    waiting
                      ? "text-fg-secondary max-md:bg-surface-page"
                      : "text-status-success-text max-md:bg-status-success-soft",
                  )}
                >
                  {waiting ? (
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
                {waiting ? (
                  <form action={cancelAlert} className="-m-3 shrink-0">
                    <input type="hidden" name="locale" value={locale} />
                    <input type="hidden" name="id" value={a.id} />
                    <input type="hidden" name="kind" value={a.kind} />
                    <button
                      type="submit"
                      aria-label={t("alertRemoveFor", { product: name })}
                      className={cx(
                        "flex size-11 items-center justify-center rounded-md text-fg-secondary hover:text-status-danger-text",
                        focus,
                      )}
                    >
                      <IconTrash size={18} />
                    </button>
                  </form>
                ) : null}
              </li>
            );
          })}
        </ul>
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
