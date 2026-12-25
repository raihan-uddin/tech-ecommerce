import { ButtonLink, cx, EmptyState } from "@technova/ui";
import { IconPackage, IconTruck } from "@technova/ui/icons";
import type { Metadata } from "next";
import { unstable_rethrow } from "next/navigation";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import {
  AccountMenu,
  AccountShell,
  Avatar,
  customerName,
  waitingAlertCount,
} from "../../../components/account/AccountShell.tsx";
import { AlertsPanel } from "../../../components/account/AlertsPanel.tsx";
import { ConfirmEmailNotice } from "../../../components/account/ConfirmEmailNotice.tsx";
import { FocusedStatus } from "../../../components/account/FocusedStatus.tsx";
import { CartThumb } from "../../../components/cart/CartThumb.tsx";
import { listAlerts, listOrders, requireCustomer } from "../../../lib/account.ts";
import { withQuery } from "../../../lib/auth.ts";
import { href } from "../../../lib/catalog/categories.ts";
import { hasContentPage } from "../../../lib/content.ts";
import { getStorefrontSettings } from "../../../lib/data/settings.ts";
import { demandFlags } from "../../../lib/demand.ts";
import { greetingPeriod } from "../../../lib/greeting.ts";
import { isActive, PROGRESS_STEPS, progressOf } from "../../../lib/orders.ts";
import type { OwnAlert } from "../../../lib/own-demand.ts";
import { routes } from "../../../lib/routes.ts";

// Reads the request (cookies or query), so it is never cached; see lib/static-params.ts (issue 1098).
export const dynamic = "force-dynamic";

// Account dashboard /account (#220; F-25 252:49777, M10 30:15192, TT-05 259:35151): greeting,
// stat cards, the newest order still on its way, the stock and price alerts (issue 789: while the
// shop takes Notify me sign-ups), quick actions; on phones the profile card, the stats and the
// account menu. Figma's reward points and wishlist cards come with those features (C-D14);
// warranty, builder and referral stay out. Without a session: the login page.

type Props = PageProps<"/[locale]/account">;

const frame = "rounded-card border border-line-default bg-surface-card";
const card = cx(frame, "p-5");
const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "auth" });
  return { title: t("accountTitle"), robots: { index: false, follow: false } };
}

export default async function AccountPage({ params, searchParams }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const query = await searchParams;
  const here = withQuery(routes.account, query);
  const customer = await requireCustomer(locale, here);
  const removed = query.removed !== undefined;
  const [t, orders, alerts] = await Promise.all([
    getTranslations({ locale, namespace: "account" }),
    listOrders(locale, here),
    dashboardAlerts(locale, here),
  ]);
  // One read for the panel and the menu badge.
  const alertCount = await waitingAlertCount(locale, alerts ?? undefined);
  const name = customerName(customer);
  const active = orders.filter((o) => isActive(o.status));
  const current = active[0];
  const ordersHref = href(routes.accountOrders, locale);
  const given = customer.first_name || name;
  const period = greetingPeriod();
  const greeting =
    period === "morning"
      ? "greetingMorning"
      : period === "afternoon"
        ? "greetingAfternoon"
        : "greetingEvening";
  const tiles = [
    {
      id: "orders",
      Icon: IconPackage,
      value: orders.length,
      label: t("statOrders"),
      tone: "text-brand-primary-text",
      className: "",
    },
    {
      id: "active",
      Icon: IconTruck,
      value: active.length,
      label: t("statActive"),
      tone: "text-status-warning-text",
      className: "",
    },
  ];

  return (
    <AccountShell
      locale={locale}
      customer={customer}
      active="dashboard"
      orders={orders}
      {...(alerts ? { alerts } : {})}
      lead={
        <header className="flex flex-col gap-1 max-md:sr-only">
          <h1 className="text-h2 text-fg-primary lg:text-h1">{t(greeting, { name: given })}</h1>
          <p className="text-body text-fg-secondary">{t("intro")}</p>
        </header>
      }
    >
      <ConfirmEmailNotice locale={locale} path={routes.account} />

      {/* M10: who is signed in (the sidebar shows it from tablet up). */}
      <div className="flex items-center gap-3 rounded-card bg-brand-primary p-4 text-brand-on-primary md:hidden">
        <Avatar customer={customer} className="bg-surface-card text-brand-primary-text" />
        <p className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-h3">{name}</span>
          <span className="text-caption tabular-nums">{customer.phone}</span>
        </p>
      </div>

      <dl className="grid grid-cols-2 gap-2 md:gap-4">
        {tiles.map(({ id, Icon, value, label, tone, className }) => (
          <div key={id} className={cx(frame, "flex flex-col-reverse gap-2 p-3 md:p-5", className)}>
            <dt className="text-caption text-fg-secondary md:text-body">{label}</dt>
            <dd className="flex flex-col gap-2 text-h2 tabular-nums text-fg-primary md:text-h1">
              <Icon size={24} className={tone} />
              {value}
            </dd>
          </div>
        ))}
      </dl>

      <AccountMenu
        locale={locale}
        active="dashboard"
        variant="list"
        activeCount={active.length}
        alertCount={alertCount}
        className="rounded-card border border-line-default bg-surface-card p-1 md:hidden"
      />

      {current ? (
        <section
          aria-labelledby="active-order"
          className={cx(card, "flex flex-col gap-3.5 max-md:hidden")}
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h2 id="active-order" className="text-h3 text-fg-primary">
              {t("activeOrder")}
            </h2>
            <a
              href={ordersHref}
              className={cx(
                "tap-target rounded-xs text-body font-semibold text-brand-primary-text hover:underline",
                focus,
              )}
            >
              {t("viewAll")} →
            </a>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <CartThumb src={current.thumbnail} />
            <p className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-body font-semibold text-fg-primary">
                {t("orderNumber", { number: String(current.displayId) })}
                {" · "}
                {current.titles.length > 1
                  ? t("moreItems", {
                      title: current.titles[0] ?? "",
                      count: current.titles.length - 1,
                    })
                  : current.titles[0]}
              </span>
              <span className="text-caption text-status-success-text">
                {t(`statusLine.${current.status}`)}
              </span>
            </p>
            <ButtonLink href={`${ordersHref}/${current.id}`}>{t("track")}</ButtonLink>
          </div>
          <div aria-hidden className="flex gap-1">
            {Array.from({ length: PROGRESS_STEPS }, (_, i) => (
              <span
                key={i}
                className={cx(
                  "h-1.5 flex-1 rounded-full",
                  i < progressOf(current.status) ? "bg-status-success" : "bg-line-default",
                )}
              />
            ))}
          </div>
        </section>
      ) : orders.length ? null : (
        <EmptyState
          className={card}
          icon={<IconPackage size={24} />}
          title={t("noOrdersTitle")}
          description={
            <>
              {t("noOrdersText")} {t("guestOrdersText")}{" "}
              <a
                href={href(routes.trackOrder, locale)}
                className={cx("rounded-xs font-semibold text-brand-primary-text underline", focus)}
              >
                {t("guestOrdersLink")}
              </a>
            </>
          }
          action={<ButtonLink href={href(routes.home, locale)}>{t("startShopping")}</ButtonLink>}
        />
      )}

      {removed ? (
        <FocusedStatus
          className={cx("self-start rounded-xs text-body font-medium text-fg-primary", focus)}
        >
          {t("alertRemoved")}
        </FocusedStatus>
      ) : null}
      {alerts?.length ? <AlertsPanel locale={locale} alerts={alerts} /> : null}

      <section
        aria-labelledby="quick-actions"
        className={cx(card, "flex flex-col gap-3 max-md:hidden")}
      >
        <h2 id="quick-actions" className="text-h3 text-fg-primary">
          {t("quickActions")}
        </h2>
        <div className="flex flex-wrap gap-2.5">
          <ButtonLink href={ordersHref} variant="secondary">
            {t("trackAnOrder")}
          </ButtonLink>
          {hasContentPage("track-order", locale) ? (
            <ButtonLink href={href(routes.trackOrder, locale)} variant="secondary">
              {t("trackingHelp")}
            </ButtonLink>
          ) : null}
          <ButtonLink href={`${href(routes.accountAddresses, locale)}?add=1`} variant="secondary">
            {t("addAddress")}
          </ButtonLink>
          <ButtonLink href={href(routes.home, locale)} variant="secondary">
            {t("continueShopping")}
          </ButtonLink>
        </div>
      </section>
    </AccountShell>
  );
}

/**
 * The customer's alerts for the dashboard's panel (issue 789): none while the shop has Notify me
 * off, and none when the read fails (the dashboard still renders, without the panel).
 */
async function dashboardAlerts(locale: Locale, here: string): Promise<OwnAlert[] | null> {
  if (!demandFlags((await getStorefrontSettings())?.demand).notify) return null;
  try {
    return await listAlerts(locale, here);
  } catch (err) {
    unstable_rethrow(err);
    console.error("account dashboard: alerts failed", err);
    return null;
  }
}
