import { Alert, ButtonLink, cx, formatDate, formatPrice } from "@technova/ui";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AccountShell } from "../../../../../components/account/AccountShell.tsx";
import { OrderStatusBadge } from "../../../../../components/account/OrderStatusBadge.tsx";
import { TrackingTimeline } from "../../../../../components/account/TrackingTimeline.tsx";
import { CartThumb } from "../../../../../components/cart/CartThumb.tsx";
import { getOrderDetail, requireCustomer } from "../../../../../lib/account.ts";
import { storedAddressText } from "../../../../../lib/addresses.ts";
import { href } from "../../../../../lib/catalog/categories.ts";
import { hasContentPage } from "../../../../../lib/content.ts";
import { addressLine, getBusinessSettings } from "../../../../../lib/data/settings.ts";
import { paidOnline } from "../../../../../lib/order.ts";
import { timeline, trackingStatus } from "../../../../../lib/orders.ts";
import { routes } from "../../../../../lib/routes.ts";

// Order detail with shipment timeline /account/orders/:id (#238; F-27 252:50857, M20 136:614):
// status, the timeline the backend records at launch (placed, handed to the courier, delivered;
// or ready / collected for store pickup), courier and tracking number per shipment (manual
// courier booking, #624), items, address and payment. Someone else's order id is a 404. The invoice
// PDF comes through /api/account/orders/:id/invoice (issue 789). Returns, reviews and courier ETA
// are not available at launch.

type Props = PageProps<"/[locale]/account/orders/[id]">;

const card = "rounded-card border border-line-default bg-surface-card p-5";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "account" });
  // No order number in the title: it would be read before the ownership check.
  return { title: t("orders"), robots: { index: false, follow: false } };
}

export default async function OrderPage({ params }: Props) {
  const { locale: rawLocale, id } = await params;
  const locale = rawLocale as Locale;
  setRequestLocale(locale);
  const path = `${routes.accountOrders}/${id}`;
  const customer = await requireCustomer(locale, path);
  const [t, { order, tracking }, settings] = await Promise.all([
    getTranslations({ locale, namespace: "account" }),
    getOrderDetail(locale, path, id),
    getBusinessSettings(),
  ]);

  const number = String(order.display_id);
  const status = trackingStatus(tracking);
  const pickup = tracking.fulfilment === "pickup";
  const payment = paidOnline(order) ? t("paidOnline") : pickup ? t("showroom") : t("cod");
  const ready = (order.metadata?.pickup_ready as { at?: unknown } | undefined)?.at;
  const steps = timeline(
    tracking,
    String(order.created_at),
    typeof ready === "string" ? ready : null,
  );
  const items = order.items ?? [];
  const a = order.shipping_address;
  const shipping = order.shipping_total ?? 0;
  const showroom = settings ? addressLine(settings, locale) : undefined;
  const ordersHref = href(routes.accountOrders, locale);

  return (
    <AccountShell
      locale={locale}
      customer={customer}
      active="orders"
      crumbs={[{ label: t("orders"), href: ordersHref }, { label: t("orderNumber", { number }) }]}
    >
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="flex flex-wrap items-center gap-3 text-h1 tabular-nums text-fg-primary">
            {t("orderTitle", { number })}
            <OrderStatusBadge status={status} label={t(`status.${status}`)} />
          </h1>
          <p className="text-body text-fg-secondary">
            {t("placedOn", { date: formatDate(order.created_at, locale) })}
            {" · "}
            {payment}
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <ButtonLink
            href={`/api/account/orders/${encodeURIComponent(id)}/invoice?locale=${locale}`}
            variant="secondary"
            download
          >
            {t("downloadInvoice")}
          </ButtonLink>
          {hasContentPage("contact", locale) ? (
            <ButtonLink href={href(routes.contact, locale)} variant="secondary">
              {t("needHelp")}
            </ButtonLink>
          ) : null}
        </div>
      </header>

      {status === "cancelled" ? <Alert variant="warning">{t("cancelledNotice")}</Alert> : null}

      <section aria-labelledby="tracking" className={cx(card, "flex flex-col gap-4")}>
        <h2 id="tracking" className="text-h3 text-fg-primary">
          {t("tracking")}
        </h2>
        <TrackingTimeline
          steps={steps}
          shipments={tracking.shipments}
          status={status}
          pickup={pickup}
          locale={locale}
        />
      </section>

      <section
        aria-labelledby="items"
        className="overflow-hidden rounded-card border border-line-default bg-surface-card"
      >
        <h2
          id="items"
          className="bg-surface-page px-5 py-3 text-body font-semibold text-fg-primary"
        >
          {t("items", { count: items.length })}
        </h2>
        <ul className="flex flex-col divide-y divide-line-default px-5">
          {items.map((i) => (
            <li key={i.id} data-testid="order-item" className="flex items-center gap-4 py-4">
              <CartThumb src={i.thumbnail ?? undefined} />
              <p className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-body font-medium text-fg-primary">
                  {i.product_title ?? i.title}
                </span>
                <span className="text-caption text-fg-secondary">
                  {t("qty", { count: i.quantity })}
                </span>
              </p>
              <span className="text-body font-semibold tabular-nums text-fg-primary">
                {formatPrice(i.total ?? i.unit_price * i.quantity)}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <div className="grid grid-cols-1 items-start gap-5 md:grid-cols-2">
        <section aria-labelledby="address" className={cx(card, "flex flex-col gap-2")}>
          <h2 id="address" className="text-h3 text-fg-primary">
            {pickup ? t("pickupAt") : t("deliveryAddress")}
          </h2>
          <p className="text-body text-fg-secondary">
            {[a?.first_name, a?.phone].filter(Boolean).join(" · ")}
          </p>
          <p className="text-body text-fg-secondary">
            {pickup ? showroom : a ? storedAddressText(a, locale) : null}
          </p>
        </section>
        <section aria-labelledby="payment" className={cx(card, "flex flex-col gap-2")}>
          <h2 id="payment" className="text-h3 text-fg-primary">
            {t("payment")}
          </h2>
          <p className="text-body text-fg-secondary">{payment}</p>
          <dl className="flex flex-col gap-1.5 text-body">
            {(
              [
                [t("subtotal"), formatPrice(order.item_total ?? order.total - shipping)],
                [t("delivery"), shipping ? formatPrice(shipping) : t("free")],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="flex justify-between gap-4">
                <dt className="text-fg-secondary">{label}</dt>
                <dd className="tabular-nums text-fg-primary">{value}</dd>
              </div>
            ))}
            <div className="flex justify-between gap-4 border-t border-line-default pt-1.5 font-semibold text-fg-primary">
              <dt>{t("total")}</dt>
              <dd className="tabular-nums" data-testid="order-total">
                {formatPrice(order.total)}
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </AccountShell>
  );
}
