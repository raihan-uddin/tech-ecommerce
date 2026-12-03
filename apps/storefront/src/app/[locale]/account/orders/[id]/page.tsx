import { Alert, ButtonLink, cx, formatDate, formatPrice } from "@technova/ui";
import { IconCheck } from "@technova/ui/icons";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AccountShell } from "../../../../../components/account/AccountShell.tsx";
import { OrderStatusBadge } from "../../../../../components/account/OrderStatusBadge.tsx";
import { CartThumb } from "../../../../../components/cart/CartThumb.tsx";
import { getOrderDetail, requireCustomer } from "../../../../../lib/account.ts";
import { href } from "../../../../../lib/catalog/categories.ts";
import { hasContentPage } from "../../../../../lib/content.ts";
import { addressLine, getBusinessSettings } from "../../../../../lib/data/settings.ts";
import { formatDateTime, timeline, trackingStatus } from "../../../../../lib/orders.ts";
import { routes } from "../../../../../lib/routes.ts";

// Order detail with shipment timeline /account/orders/:id (#238; F-27 252:50857, M20 136:614):
// status, the timeline the backend records at launch (placed, handed to the courier, delivered;
// or ready / collected for store pickup), courier and tracking number per shipment (manual
// courier booking, #624), items, address and payment. Someone else's order id is a 404. Invoice
// download, returns, reviews and courier ETA are not available at launch.

type Props = PageProps<"/[locale]/account/orders/[id]">;

const card = "rounded-card border border-line-default bg-surface-card p-5";
const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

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
            {pickup ? t("showroom") : t("cod")}
          </p>
        </div>
        {hasContentPage("contact", locale) ? (
          <ButtonLink href={href(routes.contact, locale)} variant="secondary">
            {t("needHelp")}
          </ButtonLink>
        ) : null}
      </header>

      {status === "cancelled" ? <Alert variant="warning">{t("cancelledNotice")}</Alert> : null}

      <section aria-labelledby="tracking" className={cx(card, "flex flex-col gap-4")}>
        <h2 id="tracking" className="text-h3 text-fg-primary">
          {t("tracking")}
        </h2>
        <ol className="flex flex-col">
          {steps.map((s, i) => (
            <li
              key={s.key}
              data-testid="timeline-step"
              data-done={s.done}
              className="relative flex gap-3.5 pb-5 last:pb-0"
            >
              {i < steps.length - 1 ? (
                <span
                  aria-hidden
                  className={cx(
                    "absolute top-6 bottom-0 left-3 w-0.5 -translate-x-1/2",
                    steps[i + 1]!.done ? "bg-status-success" : "bg-line-default",
                  )}
                />
              ) : null}
              <span
                aria-hidden
                className={cx(
                  "flex size-6 shrink-0 items-center justify-center rounded-full",
                  s.done
                    ? "bg-status-success text-status-on-success"
                    : "border border-line-strong bg-surface-page",
                )}
              >
                {s.done ? <IconCheck size={16} /> : null}
              </span>
              <p className="flex flex-col gap-0.5">
                <span
                  className={cx(
                    "text-body font-semibold",
                    s.done ? "text-fg-primary" : "text-fg-secondary",
                  )}
                >
                  {t(`step.${s.key}`)}
                  <span className="sr-only">: {s.done ? t("done") : t("pending")}</span>
                </span>
                {s.done && s.at ? (
                  <time dateTime={s.at} className="text-caption text-fg-secondary">
                    {formatDateTime(s.at, locale)}
                  </time>
                ) : null}
              </p>
            </li>
          ))}
        </ol>

        {tracking.shipments.length ? (
          <ul
            aria-label={t("shipments")}
            className="flex flex-col gap-3 border-t border-line-default pt-4"
          >
            {tracking.shipments.map((s, i) => (
              <li
                key={i}
                data-testid="shipment"
                className="flex flex-wrap items-center gap-x-4 gap-y-1 text-body text-fg-primary"
              >
                {s.courier ? <span>{t("courier", { name: s.courier })}</span> : null}
                {s.tracking_number ? (
                  <span className="font-semibold tabular-nums">
                    {t("trackingNumber", { number: s.tracking_number })}
                  </span>
                ) : null}
                {s.tracking_url ? (
                  <a
                    href={s.tracking_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={cx(
                      "rounded-xs font-semibold text-brand-primary-text underline",
                      focus,
                    )}
                  >
                    {t("trackOnCourier")}
                    <span className="sr-only"> ({t("newTab")})</span>
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        ) : status === "cancelled" || status === "delivered" ? null : (
          <p className="border-t border-line-default pt-4 text-body text-fg-secondary">
            {pickup ? t("pickupNote") : t("noShipmentYet")}
          </p>
        )}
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
            {pickup
              ? showroom
              : // Dhaka is both a district and a division: say it once.
                [...new Set([a?.address_1, a?.address_2, a?.city, a?.province])]
                  .filter(Boolean)
                  .join(", ")}
          </p>
        </section>
        <section aria-labelledby="payment" className={cx(card, "flex flex-col gap-2")}>
          <h2 id="payment" className="text-h3 text-fg-primary">
            {t("payment")}
          </h2>
          <p className="text-body text-fg-secondary">{pickup ? t("showroom") : t("cod")}</p>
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
