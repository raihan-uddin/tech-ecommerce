import {
  Button,
  ButtonLink,
  cx,
  EmptyState,
  formatDate,
  formatPrice,
  Input,
  Pagination,
} from "@technova/ui";
import { IconPackage, IconSearch } from "@technova/ui/icons";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AccountShell } from "../../../../components/account/AccountShell.tsx";
import { OrderStatusBadge } from "../../../../components/account/OrderStatusBadge.tsx";
import { CartThumb } from "../../../../components/cart/CartThumb.tsx";
import { listOrders, MAX_ORDERS, requireCustomer } from "../../../../lib/account.ts";
import { href } from "../../../../lib/catalog/categories.ts";
import {
  ORDER_TABS,
  pageOrders,
  parseQuery,
  parseTab,
  type OrderTab,
} from "../../../../lib/orders.ts";
import { withQuery } from "../../../../lib/auth.ts";
import { routes } from "../../../../lib/routes.ts";

// My orders /account/orders (#221; F-26 252:50301, M19 136:518): the customer's own orders with
// status tabs (counts), search by order number or product, 10 per page. Tabs and search are links
// and a GET form, so the page works without JavaScript. No Returns tab, invoice, review or
// "Buy again" at launch.

type Props = PageProps<"/[locale]/account/orders">;

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "account" });
  return { title: t("orders"), robots: { index: false, follow: false } };
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function OrdersPage({ params, searchParams }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const sp = await searchParams;
  const here = withQuery(routes.accountOrders, sp);
  const customer = await requireCustomer(locale, here);
  const [t, all] = await Promise.all([
    getTranslations({ locale, namespace: "account" }),
    listOrders(locale, here),
  ]);
  const tab = parseTab(one(sp.status));
  const q = parseQuery(one(sp.q));
  const list = pageOrders(all, { tab, q, page: Number(one(sp.page)) });
  const base = href(routes.accountOrders, locale);
  const query = (to: OrderTab, search = q) => {
    const p = new URLSearchParams();
    if (to !== "all") p.set("status", to);
    if (search) p.set("q", search);
    return p.toString();
  };
  const tabHref = (to: OrderTab) => (query(to) ? `${base}?${query(to)}` : base);

  return (
    <AccountShell locale={locale} customer={customer} active="orders" orders={all}>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-h1 text-fg-primary">{t("orders")}</h1>
          <p className="text-body text-fg-secondary">
            {all.length >= MAX_ORDERS
              ? t("ordersCapped", { count: all.length })
              : t("ordersCount", { count: all.length })}
          </p>
        </div>
        {all.length ? (
          <form
            action={base}
            role="search"
            // Named, so it differs from the header's product search landmark.
            aria-label={t("search")}
            className="flex w-full items-end gap-2 md:w-auto"
          >
            {tab !== "all" ? <input type="hidden" name="status" value={tab} /> : null}
            <Input
              className="flex-1 md:w-70"
              label={t("search")}
              hideLabel
              name="q"
              type="search"
              defaultValue={q}
              placeholder={t("search")}
              prefix={<IconSearch size={18} />}
            />
            <Button type="submit" variant="secondary">
              {t("searchButton")}
            </Button>
          </form>
        ) : null}
      </header>

      {all.length ? (
        <nav aria-label={t("tabs")}>
          <ul className="flex gap-2 overflow-x-auto p-0.5">
            {ORDER_TABS.map((id) => (
              <li key={id} className="shrink-0">
                <a
                  href={tabHref(id)}
                  aria-current={id === tab ? "page" : undefined}
                  className={cx(
                    "inline-flex min-h-11 items-center rounded-full border px-4 text-body font-medium md:min-h-10",
                    id === tab
                      ? "border-brand-primary bg-brand-primary text-brand-on-primary"
                      : "border-line-default bg-surface-card text-fg-primary hover:border-brand-primary",
                    focus,
                  )}
                >
                  {t(`tab.${id}`, { count: list.counts[id] })}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}

      {list.rows.length ? (
        <ul className="flex flex-col gap-5">
          {list.rows.map((o) => {
            const number = t("orderNumber", { number: String(o.displayId) });
            return (
              <li
                key={o.id}
                data-testid="order-card"
                className="flex flex-wrap items-center gap-4 rounded-card border border-line-default bg-surface-card p-4"
              >
                <CartThumb src={o.thumbnail} />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <p className="flex flex-wrap items-center gap-2.5">
                    <span className="text-body font-semibold tabular-nums text-fg-primary">
                      {number}
                    </span>
                    <OrderStatusBadge status={o.status} label={t(`status.${o.status}`)} />
                  </p>
                  <p className="truncate text-body text-fg-primary">{o.titles[0]}</p>
                  <p className="text-caption text-fg-secondary">
                    {t("orderMeta", {
                      date: formatDate(o.placedAt, locale),
                      count: o.itemCount,
                    })}
                  </p>
                </div>
                <p className="text-h4 tabular-nums text-fg-primary">{formatPrice(o.total)}</p>
                <ButtonLink
                  href={`${base}/${o.id}`}
                  variant="secondary"
                  aria-label={t("detailsFor", { number })}
                  className="max-md:w-full"
                >
                  {t("details")}
                </ButtonLink>
              </li>
            );
          })}
        </ul>
      ) : all.length ? (
        <EmptyState
          className="rounded-card border border-line-default bg-surface-card"
          icon={<IconSearch size={24} />}
          title={t("noMatchTitle")}
          description={t("noMatchText")}
          action={
            <ButtonLink href={base} variant="secondary">
              {t("clearSearch")}
            </ButtonLink>
          }
        />
      ) : (
        <EmptyState
          className="rounded-card border border-line-default bg-surface-card"
          icon={<IconPackage size={24} />}
          title={t("noOrdersTitle")}
          description={t("noOrdersText")}
          action={<ButtonLink href={href(routes.home, locale)}>{t("startShopping")}</ButtonLink>}
        />
      )}

      <Pagination
        page={list.page}
        totalPages={list.totalPages}
        basePath={base}
        query={query(tab)}
        label={t("pagination")}
        previousLabel={t("previous")}
        nextLabel={t("next")}
        pageLabel={t("page")}
      />
    </AccountShell>
  );
}
