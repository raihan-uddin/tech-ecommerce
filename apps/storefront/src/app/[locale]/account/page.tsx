import { ButtonLink, cx, EmptyState } from "@technova/ui";
import { IconGift, IconHeart, IconPackage, IconTruck } from "@technova/ui/icons";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import {
  AccountMenu,
  AccountShell,
  Avatar,
  customerName,
} from "../../../components/account/AccountShell.tsx";
import { CartThumb } from "../../../components/cart/CartThumb.tsx";
import { listOrders, requireCustomer } from "../../../lib/account.ts";
import { href } from "../../../lib/catalog/categories.ts";
import { hasContentPage } from "../../../lib/content.ts";
import { greetingPeriod } from "../../../lib/greeting.ts";
import { isActive, PROGRESS_STEPS, progressOf } from "../../../lib/orders.ts";
import { routes } from "../../../lib/routes.ts";

// Account dashboard /account (#220; F-25 252:49777, M10 30:15192, TT-05 259:35151): greeting,
// four stat cards, the newest order still on its way, quick actions; on phones the profile card,
// three stats and the account menu. Reward points and wishlist have no backend, so those cards
// are zero. Warranty, builder, referral and alerts stay out. Without a session: the login page.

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

export default async function AccountPage({ params }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const customer = await requireCustomer(locale, routes.account);
  const [t, orders] = await Promise.all([
    getTranslations({ locale, namespace: "account" }),
    listOrders(locale, routes.account),
  ]);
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
  // Points and wishlist have no backend yet: the cards show zero.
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
    {
      id: "points",
      Icon: IconGift,
      value: 0,
      label: t("statPoints"),
      tone: "text-brand-primary-text",
      className: "",
    },
    {
      id: "wishlist",
      Icon: IconHeart,
      value: 0,
      label: t("statWishlist"),
      tone: "text-brand-primary-text",
      className: "max-md:hidden",
    },
  ];

  return (
    <AccountShell
      locale={locale}
      customer={customer}
      active="dashboard"
      lead={
        <header className="flex flex-col gap-1 max-md:hidden">
          <h1 className="text-h2 text-fg-primary lg:text-h1">{t(greeting, { name: given })}</h1>
          <p className="text-body text-fg-secondary">{t("intro")}</p>
        </header>
      }
    >
      {/* M10: who is signed in (the sidebar shows it from tablet up). */}
      <div className="flex items-center gap-3 rounded-card bg-brand-primary p-4 text-brand-on-primary md:hidden">
        <Avatar customer={customer} className="bg-surface-card text-brand-primary-text" />
        <p className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-h3">{name}</span>
          <span className="text-caption tabular-nums">{customer.phone}</span>
        </p>
      </div>

      <dl className="grid grid-cols-3 gap-2 md:grid-cols-4 md:gap-4">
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
          description={t("noOrdersText")}
          action={<ButtonLink href={href(routes.home, locale)}>{t("startShopping")}</ButtonLink>}
        />
      )}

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
