import { orderAmounts } from "@technova/clients/order-amounts";
import { Alert, ButtonLink, cx, formatDate, formatPrice } from "@technova/ui";
import type { Metadata } from "next";
import { NextIntlClientProvider, type Locale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { AccountShell } from "../../../../../components/account/AccountShell.tsx";
import { CancelOrder } from "../../../../../components/account/CancelOrder.tsx";
import { OrderStatusBadge } from "../../../../../components/account/OrderStatusBadge.tsx";
import { TrackingTimeline } from "../../../../../components/account/TrackingTimeline.tsx";
import { DropQueryParam } from "../../../../../components/DropQueryParam.tsx";
import { FocusedAlert } from "../../../../../components/FocusedAlert.tsx";
import { ExchangeStates } from "../../../../../components/track/ExchangeStates.tsx";
import { ReturnStates } from "../../../../../components/track/ReturnStates.tsx";
import { CartThumb } from "../../../../../components/cart/CartThumb.tsx";
import { getOrderDetail, requireCustomer } from "../../../../../lib/account.ts";
import { cancelOrder } from "../../../../../lib/actions/account.ts";
import { withQuery } from "../../../../../lib/auth.ts";
import { backendClientHeaders } from "../../../../../lib/backend-headers.ts";
import { storedAddressText } from "../../../../../lib/addresses.ts";
import { areaName } from "../../../../../lib/area-names.ts";
import { href } from "../../../../../lib/catalog/categories.ts";
import { linkablePages } from "../../../../../lib/data/cms-pages.ts";
import { addressLine, getBusinessSettings } from "../../../../../lib/data/settings.ts";
import { paidOnline, stockShort } from "../../../../../lib/order.ts";
import { getReturnInfo } from "../../../../../lib/order-return.ts";
import {
  etaDate,
  lineInExchanges,
  lineWarrantyMonths,
  orderReturns,
  timeline,
  trackingStatus,
} from "../../../../../lib/orders.ts";
import { routes } from "../../../../../lib/routes.ts";

// Order detail with shipment timeline /account/orders/:id (#238; F-27 252:50857, M20 136:614):
// status, the timeline the backend records at launch (placed, handed to the courier, delivered;
// or ready / collected for store pickup), courier and tracking number per shipment (manual
// courier booking, #624), items, address and payment. Someone else's order id is a 404. The invoice
// PDF comes through /api/account/orders/:id/invoice (issue 789). "Request return" shows only
// while the backend says a return can be requested (issue 230). Reviews and a courier ETA are
// not available at launch: the phone banner uses the status line, never a made-up date.

type Props = PageProps<"/[locale]/account/orders/[id]">;

const card = "rounded-card border border-line-default bg-surface-card";
const link =
  "rounded-xs font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/** Desktop header actions, and the same pair as a phone bar above the bottom nav. */
function OrderActions({
  invoiceHref,
  helpHref,
  invoice,
  help,
  bar,
}: {
  invoiceHref: string;
  helpHref: string | null;
  invoice: string;
  help: string;
  bar?: boolean;
}) {
  const stretch = bar ? "min-h-11 flex-1" : undefined;
  return (
    <div
      data-testid={bar ? "order-actions" : undefined}
      data-order-actions={bar ? "" : undefined}
      className={
        bar
          ? "fixed inset-x-0 bottom-16 z-30 flex gap-3 border-t border-line-default bg-surface-card px-gutter py-2 md:hidden"
          : "hidden flex-wrap gap-3 md:flex"
      }
    >
      <ButtonLink href={invoiceHref} variant="secondary" className={stretch}>
        {invoice}
      </ButtonLink>
      {helpHref ? (
        <ButtonLink href={helpHref} variant="secondary" className={stretch}>
          {help}
        </ButtonLink>
      ) : null}
    </div>
  );
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "account" });
  // No order number in the title: it would be read before the ownership check.
  return { title: t("orders"), robots: { index: false, follow: false } };
}

export default async function OrderPage({ params, searchParams }: Props) {
  const { locale: rawLocale, id } = await params;
  const locale = rawLocale as Locale;
  setRequestLocale(locale);
  const query = await searchParams;
  const path = withQuery(`${routes.accountOrders}/${id}`, query);
  const customer = await requireCustomer(locale, path);
  const [t, tPdp, tCancel, tReturn, tExchange, messages, { order, tracking }, settings] =
    await Promise.all([
      getTranslations({ locale, namespace: "account" }),
      getTranslations({ locale, namespace: "pdp" }),
      getTranslations({ locale, namespace: "cancelOrder" }),
      getTranslations({ locale, namespace: "returnRequest" }),
      getTranslations({ locale, namespace: "exchange" }),
      getMessages({ locale }),
      getOrderDetail(locale, path, id),
      getBusinessSettings(),
    ]);

  const number = String(order.display_id);
  const status = trackingStatus(tracking);
  const pickup = tracking.fulfilment === "pickup";
  const { money } = tracking;
  const payment = paidOnline(order) ? t("paidOnline") : pickup ? t("showroom") : t("cod");
  const ready = (order.metadata?.pickup_ready as { at?: unknown } | undefined)?.at;
  const steps = timeline(
    tracking,
    String(order.created_at),
    typeof ready === "string" ? ready : null,
  );
  // As on the invoice and in the emails (issue 2122): the lines as ordered, what came back as its
  // own line (issue 2047), and the payment fee as a totals line, not an item.
  const amounts = orderAmounts(order);
  const a = order.shipping_address;
  const showroom = settings ? addressLine(settings, locale) : undefined;
  const ordersHref = href(routes.accountOrders, locale);
  const invoiceHref = `/api/account/orders/${encodeURIComponent(id)}/invoice?locale=${locale}&back=order`;
  const linkable = await linkablePages(locale);
  const helpHref = linkable("help") ? href(routes.help, locale) : null;
  // Only a delivered order can be returned; the backend says whether, and until when.
  const returns =
    tracking.status === "delivered" ? await getReturnInfo(id, await backendClientHeaders()) : null;
  // After two refusals the text says so for both, so a refusal without the shop's message is left out.
  const limit = returns?.block === "request_limit";
  const states = orderReturns(tracking).filter(
    (r) => !(limit && r.state === "declined" && !r.message),
  );
  const refused =
    !states.length || states[0]!.state === "declined" || states[0]!.state === "closed";
  // What the customer can still do, or why not where the states above do not say it already.
  const returnNote =
    returns?.eligible && returns.deadline
      ? tReturn("until", { date: formatDate(returns.deadline, locale) })
      : returns?.block === "request_limit"
        ? tReturn("request_limit")
        : // A backend from before the states were sent (during a deploy) still says this much.
          !states.length && returns?.block === "request_pending"
          ? tReturn("request_pending")
          : refused && returns?.block === "change_open"
            ? tReturn("change_open")
            : refused && returns?.block === "window_closed"
              ? tReturn("closed")
              : null;
  const policyHref = linkable("warranty") ? href(routes.warranty, locale) : null;

  return (
    <AccountShell
      locale={locale}
      customer={customer}
      active="orders"
      crumbs={[{ label: t("orders"), href: ordersHref }, { label: t("orderNumber", { number }) }]}
    >
      {query.invoice === "failed" ? (
        <>
          <Alert variant="error" live>
            {t("invoiceFailed")}
          </Alert>
          <DropQueryParam name="invoice" />
        </>
      ) : null}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-h1 tabular-nums text-fg-primary">{t("orderTitle", { number })}</h1>
            <OrderStatusBadge status={status} label={t(`status.${status}`)} />
          </div>
          <p className="text-body text-fg-secondary">
            {t("placedOn", { date: formatDate(order.created_at, locale) })}
            {" · "}
            {payment}
          </p>
        </div>
        <OrderActions
          invoiceHref={invoiceHref}
          helpHref={helpHref}
          invoice={t("downloadInvoice")}
          help={t("needHelp")}
        />
      </header>

      {/* Just cancelled here (issue 1554): say it worked, not "call us if you did not expect it". */}
      {status === "cancelled" && query.cancelled === "1" ? (
        <Alert variant="success">{tCancel("done")}</Alert>
      ) : status === "cancelled" ? (
        <Alert variant="warning">{t("cancelledNotice")}</Alert>
      ) : (
        <p
          data-testid="status-banner"
          className="rounded-card bg-brand-primary px-4 py-3 text-body font-semibold text-brand-on-primary md:hidden"
        >
          {t(`statusLine.${status}`)}
        </p>
      )}

      {/* Paid while the stock ran out (issue 1820). Gone once the order moves on. */}
      {status === "processing" && stockShort(order) ? (
        <Alert variant="info">{t("stockCheck")}</Alert>
      ) : null}

      {/* Until staff pack it (issue 1554); the backend checks again. */}
      {tracking.can_cancel ? (
        <NextIntlClientProvider messages={{ cancelOrder: messages.cancelOrder }}>
          <CancelOrder number={tracking.display_id} cancel={cancelOrder.bind(null, id)} />
        </NextIntlClientProvider>
      ) : null}

      {/* Returns (issue 230): how each one stands, and the button while one can be requested. */}
      {states[0]?.state === "asked" && query.return === "requested" ? (
        <FocusedAlert variant="success">{tReturn("sent")}</FocusedAlert>
      ) : null}
      {states.length || returnNote ? (
        <div
          data-testid="return-request"
          className={cx(card, "flex flex-wrap items-center justify-between gap-3 p-5")}
        >
          <div className="flex min-w-0 flex-col gap-3">
            <ReturnStates returns={states} locale={locale} />
            {returnNote || policyHref ? (
              <p className="text-body text-fg-secondary">
                {returnNote}{" "}
                {policyHref ? (
                  <a href={policyHref} className={link}>
                    {tReturn("policy")}
                  </a>
                ) : null}
              </p>
            ) : null}
          </div>
          {returns?.eligible ? (
            <ButtonLink
              href={href(`${routes.accountOrders}/${id}/return`, locale)}
              variant="secondary"
            >
              {tReturn("button")}
            </ButtonLink>
          ) : null}
        </div>
      ) : null}

      {tracking.exchanges?.length ? (
        <div className={cx(card, "p-5")}>
          <ExchangeStates exchanges={tracking.exchanges} locale={locale} />
        </div>
      ) : null}

      <section aria-labelledby="tracking" className={cx(card, "p-6")}>
        <TrackingTimeline
          title={
            <h2 id="tracking" className="text-h3 text-fg-primary">
              {t("tracking")}
            </h2>
          }
          steps={steps}
          shipments={tracking.shipments}
          status={status}
          pickup={pickup}
          locale={locale}
          eta={etaDate(tracking, locale)}
          didNotArrive={tracking.parcel_did_not_arrive}
        />
      </section>

      <section
        aria-labelledby="items"
        className="overflow-hidden rounded-card border border-line-default bg-surface-card"
      >
        <h2
          id="items"
          className="flex h-12 items-center bg-surface-page px-5 text-body font-semibold text-fg-primary"
        >
          {t("items", { count: amounts.items.length })}
        </h2>
        <ul className="flex flex-col divide-y divide-line-default px-5">
          {amounts.items.map(({ line: i, returned, remaining, ordered }) => {
            const months = lineWarrantyMonths(i);
            const { replacement, toReturn } = lineInExchanges(i.id, tracking.exchanges);
            return (
              <li
                key={i.id}
                data-testid="order-item"
                className="flex min-h-21 items-center gap-4 large-text:flex-wrap large-text:py-3"
              >
                <CartThumb src={i.thumbnail ?? undefined} size={56} />
                <p className="flex min-w-0 flex-1 flex-col gap-0.5 large-text:basis-2/3">
                  <span className="text-body font-medium text-fg-primary">
                    {i.product_title ?? i.title}
                  </span>
                  <span className="text-caption text-fg-secondary">
                    {t("qty", { count: i.quantity })}
                    {months ? ` · ${tPdp("warrantyMonths", { months: String(months) })}` : null}
                  </span>
                  {replacement ? (
                    <span className="text-caption font-semibold text-fg-primary">
                      {tExchange("mark")}
                    </span>
                  ) : null}
                  {toReturn > 0 ? (
                    <span className="text-caption font-semibold text-fg-primary">
                      {tExchange("toReturn", { count: toReturn })}
                    </span>
                  ) : null}
                  {returned > 0 ? (
                    <span className="text-caption text-fg-secondary">
                      {t("returnedQty", { returned, remaining })}
                    </span>
                  ) : null}
                </p>
                <span className="text-body font-semibold tabular-nums text-fg-primary">
                  {/* Before the coupon, like the cart: the discount is its own summary line. */}
                  {formatPrice(ordered)}
                </span>
              </li>
            );
          })}
        </ul>
      </section>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <section aria-labelledby="address" className={cx(card, "flex h-full flex-col gap-2 p-5")}>
          <h2 id="address" className="text-h3 text-fg-primary">
            {pickup ? t("pickupAt") : t("deliveryAddress")}
          </h2>
          <p className="text-body text-fg-secondary">
            {[a?.first_name, a?.phone].filter(Boolean).join(" · ")}
          </p>
          <p className="text-body text-fg-secondary">
            {pickup ? showroom : a ? storedAddressText(a, locale, areaName) : null}
          </p>
        </section>
        <section aria-labelledby="payment" className={cx(card, "flex h-full flex-col gap-2 p-5")}>
          <h2 id="payment" className="text-h3 text-fg-primary">
            {t("payment")}
          </h2>
          <p className="text-body text-fg-secondary">{payment}</p>
          <dl className="flex flex-col gap-1.5 text-body">
            {[
              { label: t("subtotal"), value: formatPrice(amounts.subtotal) },
              // Like the cart's Order Summary: "− ৳320" in the success colour.
              ...amounts.discounts.map(({ code, amount }) => ({
                label: code ? t("couponLine", { code }) : t("discount"),
                value: `− ${formatPrice(amount)}`,
                saving: true,
              })),
              ...(amounts.returned > 0
                ? [{ label: t("returnedItems"), value: `− ${formatPrice(amounts.returned)}` }]
                : []),
              {
                label: t("delivery"),
                value: amounts.delivery ? formatPrice(amounts.delivery) : t("free"),
              },
              ...(amounts.fee
                ? [
                    {
                      label: t("paymentFee", { percent: amounts.fee.percent }),
                      value: formatPrice(amounts.fee.amount),
                    },
                  ]
                : []),
              ...(amounts.adjustment
                ? [
                    {
                      label: t("adjustment"),
                      value: `${amounts.adjustment < 0 ? "− " : ""}${formatPrice(Math.abs(amounts.adjustment))}`,
                    },
                  ]
                : []),
            ].map(
              ({ label, value, saving }: { label: string; value: string; saving?: boolean }) => (
                <div key={label} className="flex justify-between gap-4">
                  <dt className="text-fg-secondary">{label}</dt>
                  <dd
                    className={cx(
                      "tabular-nums",
                      saving ? "text-status-success-text" : "text-fg-primary",
                    )}
                  >
                    {value}
                  </dd>
                </div>
              ),
            )}
            <div className="flex justify-between gap-4 border-t border-line-default pt-1.5 font-semibold text-fg-primary">
              <dt>{t("total")}</dt>
              <dd className="tabular-nums" data-testid="order-total">
                {formatPrice(amounts.total)}
              </dd>
            </div>
            {/* Part of the total, not added to it. */}
            {amounts.vat.map((v) => (
              <div
                key={v.rate_pct}
                className="flex justify-between gap-4 text-caption text-fg-secondary"
              >
                <dt>{t("vatIncluded", { rate: v.rate_pct })}</dt>
                <dd className="tabular-nums">{formatPrice(v.amount)}</dd>
              </div>
            ))}
            {money ? (
              <>
                {money.to_return > 0 ? (
                  <div className="flex justify-between gap-4">
                    <dt className="text-fg-secondary">{tExchange("toReturnValue")}</dt>
                    <dd className="tabular-nums">{`− ${formatPrice(money.to_return)}`}</dd>
                  </div>
                ) : null}
                <div className="flex justify-between gap-4">
                  <dt className="text-fg-secondary">{tExchange("paid")}</dt>
                  <dd className="tabular-nums" data-testid="order-paid">
                    {formatPrice(money.paid)}
                  </dd>
                </div>
                <div className="flex justify-between gap-4 font-semibold text-fg-primary">
                  <dt>{tExchange("due")}</dt>
                  <dd className="tabular-nums" data-testid="order-due">
                    {formatPrice(money.due)}
                  </dd>
                </div>
              </>
            ) : null}
          </dl>
        </section>
      </div>
      {/* Clears the phone bar, which sits above the bottom nav (h-16). */}
      <div aria-hidden className="h-16 md:hidden" />
      <OrderActions
        bar
        invoiceHref={invoiceHref}
        helpHref={helpHref}
        invoice={t("downloadInvoice")}
        help={t("needHelp")}
      />
    </AccountShell>
  );
}
