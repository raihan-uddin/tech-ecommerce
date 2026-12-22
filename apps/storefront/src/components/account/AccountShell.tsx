import { Breadcrumb, cx } from "@technova/ui";
import {
  IconBell,
  IconChevronLeft,
  IconChevronRight,
  IconCpu,
  IconHeart,
  IconHome,
  IconLogout,
  IconMail,
  IconMapPin,
  IconPackage,
  IconShield,
  IconTruck,
  IconUser,
} from "@technova/ui/icons";
import type { HttpTypes } from "@medusajs/types";
import type { Locale } from "next-intl";
import { unstable_rethrow } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { signOut } from "../../lib/actions/auth.ts";
import { listAlerts, listOrders } from "../../lib/account.ts";
import { href } from "../../lib/catalog/categories.ts";
import { getStorefrontSettings } from "../../lib/data/settings.ts";
import { demandFlags } from "../../lib/demand.ts";
import { isActive, type OrderRow } from "../../lib/orders.ts";
import { waitingCount, type OwnAlert } from "../../lib/own-demand.ts";
import { routes } from "../../lib/routes.ts";
import { themeFlags } from "../../lib/theme-preview.ts";

// Account area frame (#220, #224): breadcrumb, side menu on desktop (F-25 sidebar 252:49782),
// pill tabs on tablets (TT-05 259:35151). Phones (M10 30:15192) get the menu as a list on the
// dashboard and a "My account" back link on the other pages. The menu follows the Figma order
// (I252:49782;21:6804-6833); Reward Points has nothing behind it and is left out (issue 925).

export type AccountSection =
  | "dashboard"
  | "orders"
  | "wishlist"
  | "packages"
  | "alerts"
  | "quotations"
  | "warranty"
  | "addresses"
  | "profile";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

const ITEMS = [
  { id: "dashboard", path: routes.account, Icon: IconHome },
  { id: "orders", path: routes.accountOrders, Icon: IconPackage },
  { id: "track", path: routes.trackOrder, Icon: IconTruck },
  { id: "wishlist", path: routes.accountWishlist, Icon: IconHeart },
  { id: "packages", path: routes.accountPackages, Icon: IconCpu },
  { id: "alerts", path: routes.accountAlerts, Icon: IconBell },
  { id: "quotations", path: routes.accountQuotations, Icon: IconMail },
  { id: "warranty", path: routes.accountWarranty, Icon: IconShield },
  { id: "addresses", path: routes.accountAddresses, Icon: IconMapPin },
  { id: "profile", path: routes.accountProfile, Icon: IconUser },
] as const;

export const customerName = (c: HttpTypes.StoreCustomer) =>
  [c.first_name, c.last_name].filter(Boolean).join(" ");

/** "Rahim Ahmed" → "RA"; the last two digits of the number when there is no name. */
const initials = (c: HttpTypes.StoreCustomer) =>
  [c.first_name, c.last_name]
    .map((n) => [...(n ?? "").trim()][0] ?? "")
    .join("")
    .toUpperCase() || (c.phone ?? "").slice(-2);

export function Avatar({
  customer,
  className,
}: {
  customer: HttpTypes.StoreCustomer;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cx(
        "flex size-12 shrink-0 items-center justify-center rounded-full text-body font-semibold",
        className,
      )}
    >
      {initials(customer)}
    </span>
  );
}

/**
 * The account menu. `side`: the desktop sidebar; `tabs`: the tablet pills (TT-05); `list`: the
 * phone menu (M10) with chevrons. Sign out is a form, so it works without JavaScript.
 */
export async function AccountMenu({
  locale,
  active,
  variant,
  activeCount = 0,
  alertCount = 0,
  className,
}: {
  locale: Locale;
  active?: AccountSection;
  variant: "side" | "tabs" | "list";
  /** Orders in progress, for the "N active" badge on My Orders (none at 0). From `activeOrderCount`. */
  activeCount?: number;
  /** Stock alerts still waiting, for the badge on Stock Alerts (none at 0). From `waitingAlertCount`. */
  alertCount?: number;
  className?: string;
}) {
  const [t, storefront, flags] = await Promise.all([
    getTranslations({ locale, namespace: "account" }),
    getStorefrontSettings(),
    themeFlags(),
  ]);
  // Alerts are Notify me and price alert sign-ups: gone while the shop has Notify me off (#1430);
  // the wishlist while the shop has it off (Theme & layout, issue 1427); saved packages while the
  // package builder is off (issue 925).
  const shown = ITEMS.filter(
    (item) =>
      (item.id !== "alerts" || demandFlags(storefront?.demand).notify) &&
      (item.id !== "wishlist" || flags.wishlist) &&
      (item.id !== "packages" || flags.package_builder),
  );
  const list = variant === "list";
  const tabs = variant === "tabs";
  const row = cx(
    "flex items-center border text-body font-medium",
    tabs
      ? "h-9 rounded-full px-4"
      : list
        ? "min-h-11 w-full gap-3 rounded-md border-transparent px-3"
        : "h-10 w-full gap-3 rounded-md border-transparent px-3",
    focus,
  );
  const idle = tabs
    ? "border-line-default bg-surface-card hover:border-brand-primary"
    : "hover:bg-surface-page";
  const chevron = list ? <IconChevronRight size={16} className="text-fg-muted" /> : null;
  const label = (id: (typeof ITEMS)[number]["id"]) => (id === "track" ? t("trackOrder") : t(id));
  return (
    <nav aria-label={t("nav")} className={className}>
      <ul className={tabs ? "flex flex-wrap gap-2" : "flex flex-col gap-0.5"}>
        {/* The phone list is shown on the dashboard itself, so it skips that row. */}
        {shown
          .filter((item) => !list || item.id !== "dashboard")
          .map(({ id, path, Icon }) => (
            <li key={id}>
              <a
                href={href(path, locale)}
                aria-current={id === active ? "page" : undefined}
                className={cx(
                  row,
                  id !== active
                    ? cx("text-fg-primary", idle)
                    : tabs
                      ? "border-brand-primary bg-brand-primary font-semibold text-brand-on-primary"
                      : "bg-brand-primary-soft font-semibold text-brand-primary-text",
                )}
              >
                {tabs ? null : <Icon size={18} />}
                <span className="flex-1">{label(id)}</span>
                {id === "orders" && activeCount > 0 && !tabs ? (
                  <span className="rounded-badge bg-brand-accent px-1.5 text-caption font-semibold text-brand-on-accent">
                    {t("activeCount", { count: activeCount })}
                  </span>
                ) : null}
                {id === "alerts" && alertCount > 0 && !tabs ? (
                  <span className="rounded-badge bg-status-danger px-2 py-0.75 text-caption font-semibold tabular-nums text-status-on-danger">
                    <span aria-hidden>{alertCount}</span>
                    <span className="sr-only">
                      {t("alertBadge", { count: alertCount, n: String(alertCount) })}
                    </span>
                  </span>
                ) : null}
                {chevron}
              </a>
            </li>
          ))}
        {tabs ? null : (
          <li>
            <form action={signOut}>
              <input type="hidden" name="next" value={href(routes.home, locale)} />
              <button type="submit" className={cx(row, "text-left text-status-danger-text", idle)}>
                <IconLogout size={18} />
                <span className="flex-1">{t("logOut")}</span>
                {chevron}
              </button>
            </form>
          </li>
        )}
      </ul>
      {tabs ? (
        <form action={signOut} className="mt-2">
          <input type="hidden" name="next" value={href(routes.home, locale)} />
          <button
            type="submit"
            className={cx(
              "inline-flex min-h-11 items-center text-body font-semibold text-status-danger-text",
              focus,
            )}
          >
            {t("logOut")}
          </button>
        </form>
      ) : null}
    </nav>
  );
}

/**
 * Orders in progress for the menu badge. Pages that already loaded the list pass it (no second
 * fetch); otherwise it is read once here. A failure only hides the badge: it never fails the page.
 */
export async function activeOrderCount(
  locale: Locale,
  orders?: readonly OrderRow[],
): Promise<number> {
  try {
    const list = orders ?? (await listOrders(locale, routes.account));
    return list.filter((order) => isActive(order.status)).length;
  } catch (err) {
    unstable_rethrow(err);
    console.error("account menu: active order count failed", err);
    return 0;
  }
}

/**
 * Stock alerts still waiting, for the menu badge. The alerts page passes its list (no second
 * fetch). A failure only hides the badge.
 */
export async function waitingAlertCount(
  locale: Locale,
  alerts?: readonly OwnAlert[],
): Promise<number> {
  try {
    return waitingCount(alerts ?? (await listAlerts(locale, routes.account)));
  } catch (err) {
    unstable_rethrow(err);
    console.error("account menu: alert count failed", err);
    return 0;
  }
}

export async function AccountShell({
  locale,
  customer,
  active,
  crumbs = [],
  lead,
  orders,
  alerts,
  children,
}: {
  locale: Locale;
  customer: HttpTypes.StoreCustomer;
  active: AccountSection;
  /** Breadcrumb items after "My account" on pages below a section, e.g. one order. */
  crumbs?: { label: string; href?: string }[];
  /** Page title, rendered above the tablet pills and beside the sidebar. */
  lead?: ReactNode;
  /** The customer's orders when the page has loaded them, for the menu badge. */
  orders?: readonly OrderRow[];
  /** The customer's stock alerts when the page has loaded them, for the menu badge. */
  alerts?: readonly OwnAlert[];
  children: ReactNode;
}) {
  const [t, tAuth, tCommon, tCategory, activeCount, alertCount] = await Promise.all([
    getTranslations({ locale, namespace: "account" }),
    getTranslations({ locale, namespace: "auth" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "category" }),
    activeOrderCount(locale, orders),
    waitingAlertCount(locale, alerts),
  ]);
  const onDashboard = active === "dashboard" && !crumbs.length;
  const trail = crumbs.length ? crumbs : [{ label: t(active) }];
  // Phones: one step up (the section's list from a detail page, else the dashboard menu).
  const up = crumbs.find((c) => c.href) ?? {
    label: tAuth("accountTitle"),
    href: href(routes.account, locale),
  };
  return (
    <main id="main" className="mx-auto flex max-w-page flex-col gap-5 px-gutter pt-5 pb-20">
      <Breadcrumb
        className="max-lg:hidden"
        label={tCategory("breadcrumb")}
        items={[
          { label: tCommon("home"), href: href(routes.home, locale) },
          { label: tAuth("accountTitle"), href: href(routes.account, locale) },
          ...trail,
        ]}
      />
      {onDashboard ? null : (
        <a
          href={up.href}
          className={cx(
            "inline-flex min-h-11 items-center gap-1.5 self-start rounded-sm text-body font-semibold text-brand-primary-text md:hidden",
            focus,
          )}
        >
          <IconChevronLeft size={18} />
          {up.label}
        </a>
      )}
      <div className="flex items-start gap-6">
        <aside className="flex w-70 shrink-0 flex-col gap-0.5 rounded-card border border-line-default bg-surface-card p-3 max-lg:hidden">
          <div className="flex items-center gap-3 px-2 py-3">
            <Avatar customer={customer} className="bg-brand-primary text-brand-on-primary" />
            <p className="flex min-w-0 flex-col gap-0.5">
              <span className="truncate text-body font-semibold text-fg-primary">
                {customerName(customer)}
              </span>
              {/* Phone until a loyalty tier exists. No invented membership line. */}
              <span className="text-caption tabular-nums text-fg-secondary">{customer.phone}</span>
            </p>
          </div>
          <hr className="border-line-default" />
          <AccountMenu
            locale={locale}
            active={active}
            variant="side"
            activeCount={activeCount}
            alertCount={alertCount}
          />
        </aside>
        <div className="flex min-w-0 flex-1 flex-col gap-5">
          {lead}
          <AccountMenu
            locale={locale}
            active={active}
            variant="tabs"
            activeCount={activeCount}
            alertCount={alertCount}
            className="max-md:hidden lg:hidden"
          />
          {children}
        </div>
      </div>
    </main>
  );
}
