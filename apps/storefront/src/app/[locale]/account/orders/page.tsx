import { Alert, Button, ButtonLink, cx, EmptyState, formatPrice, Pagination } from "@technova/ui";
import { IconPackage, IconSearch } from "@technova/ui/icons";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AccountShell } from "../../../../components/account/AccountShell.tsx";
import { ConfirmEmailNotice } from "../../../../components/account/ConfirmEmailNotice.tsx";
import { OrderStatusBadge } from "../../../../components/account/OrderStatusBadge.tsx";
import { CartThumb } from "../../../../components/cart/CartThumb.tsx";
import { listOrders, MAX_ORDERS, requireCustomer } from "../../../../lib/account.ts";
import { buyAgain } from "../../../../lib/actions/cart.ts";
import { href } from "../../../../lib/catalog/categories.ts";
import {
  formatOrderDate,
  listAction,
  ORDER_TABS,
  pageOrders,
  parseQuery,
  parseTab,
  type OrderPay,
  type OrderRow,
  type OrderTab,
} from "../../../../lib/orders.ts";
import { withQuery } from "../../../../lib/auth.ts";
import { routes } from "../../../../lib/routes.ts";
import { ActionForm } from "../../../../components/ActionForm.tsx";

// Reads the request (cookies or query), so it is never cached; see lib/static-params.ts (issue 1098).
export const dynamic = "force-dynamic";

// My orders /account/orders (#221; F-26 252:50301, M19 136:518): the customer's own orders with
// status tabs (counts), one search field, 10 per page. Tabs and search are links and a GET form,
// so the page works without JavaScript. No Returns tab. Invoice uses the existing PDF route.
// Buy again adds the delivered order's lines to the cart.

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
  // An order placed without signing in may be missing here, with or without other orders.
  const guestOrders = (
    <>
      {t("guestOrdersText")}{" "}
      <a
        href={href(routes.trackOrder, locale)}
        className={cx("rounded-xs font-semibold text-brand-primary-text underline", focus)}
      >
        {t("guestOrdersLink")}
      </a>
    </>
  );

  return (
    <AccountShell locale={locale} customer={customer} active="orders" orders={all}>
      {one(sp.again) === "failed" ? (
        <Alert variant="warning">{t("againFailed")}</Alert>
      ) : one(sp.again) === "error" ? (
        <Alert variant="error">{t("againError")}</Alert>
      ) : null}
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
            className="w-full md:w-order-search"
          >
            {tab !== "all" ? <input type="hidden" name="status" value={tab} /> : null}
            <label htmlFor="order-search" className="sr-only">
              {t("search")}
            </label>
            <div className="flex h-11 items-center gap-2 rounded-input border border-line-strong bg-surface-card px-3 focus-within:border-brand-primary focus-within:shadow-focus md:h-9.5">
              <IconSearch size={16} className="shrink-0 text-fg-muted" />
              <input
                id="order-search"
                name="q"
                type="search"
                defaultValue={q}
                placeholder={t("search")}
                className="h-full min-h-11 w-full min-w-0 bg-transparent text-body text-fg-primary outline-none placeholder:text-fg-muted md:min-h-0"
              />
            </div>
          </form>
        ) : null}
      </header>

      <ConfirmEmailNotice locale={locale} path={routes.accountOrders} orders />

      {all.length ? (
        <nav aria-label={t("tabs")}>
          <ul className="flex gap-2 overflow-x-auto">
            {ORDER_TABS.map((id) => (
              <li key={id} className="shrink-0">
                <a
                  href={tabHref(id)}
                  aria-current={id === tab ? "page" : undefined}
                  className={cx(
                    // 36 px from tablet up. Phones stay 44: a 26 px chip in this scroller cannot grow a 44 px hit area.
                    "inline-flex items-center rounded-full border px-4 text-body font-medium max-md:min-h-11 md:h-9",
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
          {list.rows.map((o) => (
            <OrderCard key={o.id} order={o} locale={locale} base={base} t={t} />
          ))}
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
          description={
            <>
              {t("noOrdersText")} {guestOrders}
            </>
          }
          action={<ButtonLink href={href(routes.home, locale)}>{t("startShopping")}</ButtonLink>}
        />
      )}

      {all.length ? <p className="text-body text-fg-secondary">{guestOrders}</p> : null}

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

function payLabel(t: (key: "cod" | "showroom" | "paidOnline") => string, pay: OrderPay | null) {
  if (pay === "online") return t("paidOnline");
  if (pay === "showroom") return t("showroom");
  if (pay === "cod") return t("cod");
  return null;
}

function OrderCard({
  order: o,
  locale,
  base,
  t,
}: {
  order: OrderRow;
  locale: Locale;
  base: string;
  t: Awaited<ReturnType<typeof getTranslations>>;
}) {
  const number = t("orderNumber", { number: String(o.displayId) });
  const action = listAction(o.status);
  const detailHref = `${base}/${o.id}`;
  const method = payLabel(t, o.pay);
  const price = formatPrice(o.total);
  const actions = () => (
    <div className="flex flex-wrap items-center gap-2">
      <ButtonLink href={detailHref} variant="secondary" aria-label={t("detailsFor", { number })}>
        {t("details")}
      </ButtonLink>
      {action === "track" ? (
        <ButtonLink href={detailHref} variant="secondary" aria-label={t("trackFor", { number })}>
          {t("track")}
        </ButtonLink>
      ) : action === "invoice" ? (
        <ButtonLink
          href={`/api/account/orders/${encodeURIComponent(o.id)}/invoice?locale=${locale}&back=order`}
          variant="secondary"
          aria-label={t("invoiceFor", { number })}
        >
          {t("invoice")}
        </ButtonLink>
      ) : action === "again" && o.lines.length ? (
        <ActionForm action={buyAgain} adds>
          <input type="hidden" name="locale" value={locale} />
          {o.lines.map((line, index) => (
            <span key={`${line.variantId}-${index}`}>
              <input type="hidden" name="variant_id" value={line.variantId} />
              <input type="hidden" name="quantity" value={String(line.quantity)} />
            </span>
          ))}
          <Button type="submit" aria-label={t("buyAgainFor", { number })}>
            {t("buyAgain")}
          </Button>
        </ActionForm>
      ) : null}
    </div>
  );
  return (
    <li
      data-testid="order-card"
      className="rounded-card border border-line-default bg-surface-card p-4"
    >
      <div className="flex flex-col gap-3 md:hidden">
        <div className="flex items-center justify-between gap-2">
          <span className="text-body font-semibold tabular-nums text-fg-primary">{number}</span>
          <OrderStatusBadge status={o.status} label={t(`status.${o.status}`)} />
        </div>
        <div className="flex min-w-0 items-center gap-3">
          <CartThumb src={o.thumbnail} card />
          <p className="flex min-w-0 flex-col gap-1">
            <span className="flex min-w-0 gap-1 text-body text-fg-primary large-text:flex-wrap">
              <span className="truncate">{o.titles[0]}</span>
              {o.titles.length > 1 ? (
                <span className="shrink-0 text-fg-secondary">
                  {t("orderMore", { count: o.titles.length - 1 })}
                </span>
              ) : null}
            </span>
            <span className="text-caption text-fg-secondary">
              {t("orderMeta", {
                date: formatOrderDate(o.placedAt, locale),
                count: o.itemCount,
              })}
            </span>
            <span className="text-body text-fg-secondary">
              {method ? `${price} · ${method}` : price}
            </span>
          </p>
        </div>
        {actions()}
      </div>
      <div className="hidden items-center gap-4 md:flex">
        <CartThumb src={o.thumbnail} card />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="flex flex-wrap items-center gap-2.5">
            <span className="text-body font-semibold tabular-nums text-fg-primary">{number}</span>
            <OrderStatusBadge status={o.status} label={t(`status.${o.status}`)} />
          </p>
          <p className="text-caption text-fg-secondary">
            {t("orderMeta", {
              date: formatOrderDate(o.placedAt, locale),
              count: o.itemCount,
            })}
          </p>
        </div>
        <p className="text-h3 tabular-nums text-fg-primary">{price}</p>
        {actions()}
      </div>
    </li>
  );
}
