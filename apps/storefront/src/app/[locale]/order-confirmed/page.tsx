import { typedCoupon, type DiscountSource } from "@technova/clients/discount-lines";
import { orderAmounts } from "@technova/clients/order-amounts";
import { Alert, ButtonLink, cx, EmptyState, formatPrice, OrderSummary } from "@technova/ui";
import { IconCheck, IconMapPin, IconPhone } from "@technova/ui/icons";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { cache, type ReactNode } from "react";
import { currentCustomer } from "../../../lib/account.ts";
import { storedAddressText } from "../../../lib/addresses.ts";
import { orderInstallations } from "../../../lib/builder/cart-package.ts";
import { areaName } from "../../../lib/area-names.ts";
import { href } from "../../../lib/catalog/categories.ts";
import { addressLine, getBusinessSettings, type Weekday } from "../../../lib/data/settings.ts";
import {
  getPlacedOrder,
  onlinePayment,
  PLACED_READ_LIMIT_MS,
  stockShort,
} from "../../../lib/order.ts";
import { formatHours } from "../../../lib/opening-hours.ts";
import { timeline } from "../../../lib/orders.ts";
import { withReadLimit } from "../../../lib/read-limit.ts";
import { routes } from "../../../lib/routes.ts";
import { purchaseOnceKey, purchaseParams } from "../../../lib/analytics.ts";
import { FocusedAlert } from "../../../components/FocusedAlert.tsx";
import { TrackEvent } from "../../../components/analytics/TrackEvent.tsx";
import { PlacedOrderRefresh } from "../../../components/checkout/PlacedOrderRefresh.tsx";
import { DropQueryParam } from "../../../components/DropQueryParam.tsx";
import { OrderInstallations } from "../../../components/order/OrderInstallations.tsx";

// Reads the request (cookies or query), so it is never cached; see lib/static-params.ts (issue 1098).
export const dynamic = "force-dynamic";

// Order confirmation /order-confirmed (#233, #916; F-20 252:47189, M09 30:15163). The order comes
// from the httpOnly cookie set when it was placed (lib/order.ts). No step row (the frame has
// none) and no estimated delivery date (nothing records one). The tracker shows the steps the
// backend records (lib/orders.ts timeline: placed, handed to the courier, delivered; for store
// pickup placed, ready, collected). Download Invoice (PDF) is shown only to the signed-in
// customer the order belongs to, the only one /api/account/orders/:id/invoice answers.

type Props = PageProps<"/[locale]/order-confirmed">;

/** One read of the order for the tab's title and the page. */
const placedOrder = cache(getPlacedOrder);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const [t, placed] = await Promise.all([
    getTranslations({ locale: locale as Locale, namespace: "order" }),
    // The tab's title follows the page (issue 2106). Without an answer it stays as it was.
    placedOrder().catch(() => null),
  ]);
  const order = placed ? placed.order : null;
  return {
    title: order?.status === "canceled" ? t("cancelledPageTitle") : t("title"),
    robots: { index: false, follow: false },
  };
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-fg-secondary">{label}</dt>
      <dd className="text-right font-semibold text-fg-primary">{children}</dd>
    </div>
  );
}

export default async function OrderConfirmedPage({ params, searchParams }: Props) {
  const locale = (await params).locale as Locale;
  // The shopper had cancelled this payment, but it was already taken (issue 1887).
  const late = (await searchParams).payment === "late";
  setRequestLocale(locale);
  const [t, tAccount, tDays, placed, settings, customer] = await Promise.all([
    getTranslations({ locale, namespace: "order" }),
    getTranslations({ locale, namespace: "account" }),
    getTranslations({ locale, namespace: "days" }),
    placedOrder(),
    getBusinessSettings(),
    // The account lookup only decides the invoice link: if it fails, the shopper is treated as
    // a guest and the confirmation of a placed order is still shown. Not waited for longer
    // than for the order itself.
    withReadLimit(PLACED_READ_LIMIT_MS, () => currentCustomer().catch(() => null)),
  ]);

  if (!placed) {
    return (
      <main id="main" className="mx-auto max-w-page px-gutter py-8">
        <EmptyState
          className="rounded-card border border-line-default bg-surface-card"
          headingLevel={1}
          title={t("missingTitle")}
          description={t("missingText")}
          action={<ButtonLink href={href("/", locale)}>{t("continue")}</ButtonLink>}
        />
      </main>
    );
  }

  // Placed, but the backend does not answer (issue 2109): never "try again", which reads like
  // "order again". The page asks for the details by itself, and with the button.
  if (!placed.order) {
    return (
      <main id="main" className="mx-auto flex max-w-page flex-col gap-6 px-gutter py-6 pb-12">
        <section
          data-testid="order-placed-waiting"
          className="flex flex-col items-center gap-4 rounded-card border border-line-default bg-surface-card px-4 py-8 text-center md:px-6 md:py-12"
        >
          <span
            aria-hidden
            className="flex size-19 items-center justify-center rounded-full bg-status-success-soft text-status-success-text md:size-21"
          >
            <IconCheck size={44} />
          </span>
          <h1 className="text-h1 text-fg-primary">{t("placedTitle")}</h1>
          <p role="status" className="max-w-prose text-body-lg text-fg-secondary">
            {t("placedText")}
          </p>
          <PlacedOrderRefresh label={t("placedShow")} />
        </section>
      </main>
    );
  }

  const { order, pickup } = placed;
  const gateway = onlinePayment(order);
  const paid = !!gateway;
  const a = order.shipping_address;
  const phone = a?.phone ?? "";
  // As on the invoice and in the emails (issue 2122); the payment fee is a totals line, not a product.
  const amounts = orderAmounts(order);
  // Read through ORDER_FIELDS (lib/order.ts), but not in the SDK's `StoreOrder` type.
  const { promotions } = order as Pick<DiscountSource, "promotions">;
  const coupon = typedCoupon(promotions) ?? undefined;
  const installations = orderInstallations(order.items ?? []);
  const showroom = settings ? addressLine(settings, locale) : undefined;
  const hours = settings?.opening_hours ?? [];
  const hotline = settings?.hotline;
  const address = a ? storedAddressText(a, locale, areaName) : "";
  // Cancelled since it was placed (issue 2106): the page no longer says "confirmed".
  if (order.status === "canceled") {
    return (
      <main id="main" className="mx-auto max-w-page px-gutter py-8">
        <EmptyState
          className="rounded-card border border-line-default bg-surface-card"
          headingLevel={1}
          title={t("cancelledTitle", { number: String(order.display_id) })}
          description={tAccount("cancelledNotice")}
          action={<ButtonLink href={href("/", locale)}>{t("continue")}</ButtonLink>}
        />
      </main>
    );
  }
  // Just placed: nothing is shipped, ready or delivered yet.
  const steps = timeline(
    {
      display_id: order.display_id ?? 0,
      status: "placed",
      fulfilment: pickup ? "pickup" : "delivery",
      delivered_at: null,
      shipments: [],
    },
    String(order.created_at),
    null,
  );
  const current = steps.findLastIndex((s) => s.done);
  const ownOrder = !!customer && order.customer_id === customer.id;
  const purchase = purchaseParams(order, {
    coupon,
    items: amounts.items.map((i) => i.line),
    fee: amounts.fee?.amount ?? 0,
  });

  return (
    <main id="main" className="mx-auto flex max-w-page flex-col gap-6 px-gutter py-6 pb-12">
      {/* The invoice link came back without the PDF (issue 2113). */}
      {(await searchParams).invoice === "failed" ? (
        <>
          <Alert variant="error" live>
            {tAccount("invoiceFailed")}
          </Alert>
          <DropQueryParam name="invoice" />
        </>
      ) : null}
      {/* GA4 purchase (issue 552): from the order the backend just returned, once per order in
          this browser (a reload or a second visit sends nothing), and only with consent. */}
      <TrackEvent
        name="purchase"
        once={purchaseOnceKey(purchase.transaction_id)}
        params={purchase}
      />
      {late && paid ? (
        <FocusedAlert variant="info">
          {hotline
            ? t.rich("latePaidCall", {
                phone: hotline,
                tel: (number) => <span className="whitespace-nowrap">{number}</span>,
              })
            : t("latePaid")}
        </FocusedAlert>
      ) : null}
      <section
        data-testid="order-hero"
        className="flex flex-col items-center gap-4 rounded-card border border-line-default bg-surface-card px-4 py-8 text-center md:min-h-112.5 md:justify-center md:px-6 md:pt-12 md:pb-10"
      >
        <span
          aria-hidden
          data-testid="order-check-circle"
          className="flex size-19 items-center justify-center rounded-full bg-status-success-soft text-status-success-text md:size-21"
        >
          <IconCheck size={44} />
        </span>
        {/* M09 (390): concise one-line "Order confirmed!" visually; full greeting stays in h1. */}
        <p aria-hidden="true" className="text-h1 text-fg-primary md:hidden">
          {t("confirmedShort")}
        </p>
        <h1 className="text-h1 text-fg-primary max-md:sr-only">
          {t("thanks", { name: a?.first_name ?? "" })}
        </h1>
        <p className="text-body-lg font-semibold text-fg-primary" data-testid="order-number">
          {t("number", { number: String(order.display_id) })}
        </p>
        <p className="max-w-prose text-body-lg text-fg-secondary">
          {gateway
            ? t("paidText", { amount: formatPrice(order.total), method: t(`gateway.${gateway}`) })
            : pickup
              ? t("showroomPay", { amount: formatPrice(order.total) })
              : t("codPay", { amount: formatPrice(order.total) })}
        </p>

        {/* F-20 (252:47206): status tracker, 32 px circles, 110x2 desktop connectors. */}
        <ol
          aria-label={t("trackerLabel")}
          data-testid="order-tracker"
          className="my-2 flex w-full items-start justify-center md:w-fit"
        >
          {steps.map((step, i) => (
            <li
              key={step.key}
              aria-current={i === current ? "step" : undefined}
              className="flex flex-1 items-start last:flex-none md:flex-none"
            >
              <div className="flex flex-col items-center gap-1.5">
                <span
                  aria-hidden
                  className={cx(
                    "flex size-8 shrink-0 items-center justify-center rounded-full text-caption font-semibold",
                    step.done
                      ? "bg-status-success text-status-on-success"
                      : "border border-line-strong bg-surface-card text-fg-muted",
                  )}
                >
                  {step.done ? <IconCheck size={16} /> : i + 1}
                </span>
                <span
                  className={cx(
                    "text-caption whitespace-nowrap",
                    step.done ? "font-semibold text-fg-primary" : "text-fg-muted",
                  )}
                >
                  {tAccount(`step.${step.key}`)}
                  <span className="sr-only">
                    : {step.done ? tAccount("done") : tAccount("pending")}
                  </span>
                </span>
              </div>
              {i < steps.length - 1 ? (
                <span
                  aria-hidden
                  className="mt-4 h-0.5 min-w-2 flex-1 bg-line-default md:w-27.5 md:flex-none"
                />
              ) : null}
            </li>
          ))}
        </ol>

        <p className="max-w-prose text-body text-fg-secondary">
          {stockShort(order)
            ? t("stockCheck")
            : pickup
              ? t("pickupCall", { phone })
              : t("codCall", { phone })}
          {order.email ? (
            <> {t(pickup ? "emailSentPickup" : "emailSent", { email: order.email })}</>
          ) : null}
        </p>

        <div className="mt-2 flex w-full flex-col items-center justify-center gap-3 md:w-auto md:flex-row">
          <ButtonLink
            href={href(routes.trackOrder, locale)}
            size="lg"
            className="w-full md:w-auto md:min-w-32.25"
          >
            {t("trackOrder")}
          </ButtonLink>
          {ownOrder ? (
            <ButtonLink
              href={`/api/account/orders/${encodeURIComponent(order.id)}/invoice?locale=${locale}&back=confirmed`}
              variant="secondary"
              size="lg"
              className="w-full md:w-auto"
            >
              {t("downloadInvoice")}
            </ButtonLink>
          ) : null}
          <ButtonLink
            href={href("/", locale)}
            variant="ghost"
            size="lg"
            className="w-full max-md:border max-md:border-line-strong max-md:bg-surface-card md:w-auto"
          >
            {t("continue")}
          </ButtonLink>
        </div>
      </section>

      <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-2">
        <section
          data-testid="order-details-card"
          className="flex flex-col gap-4 rounded-card border border-line-default bg-surface-card p-6"
        >
          <h2 className="text-h3 text-fg-primary">{t("details")}</h2>
          <dl className="flex flex-col gap-3 border-t border-line-default pt-4 text-body">
            <Row label={t("name")}>{a?.first_name}</Row>
            <Row label={t("phone")}>{phone}</Row>
            {!pickup && address ? <Row label={t("address")}>{address}</Row> : null}
            <Row label={t("method")}>{pickup ? t("pickup") : t("homeDelivery")}</Row>
            <Row label={t("payment")}>
              {paid ? t("paidOnline") : pickup ? t("showroom") : t("cod")}
            </Row>
          </dl>
        </section>

        <OrderSummary
          title={t("summary")}
          lines={[
            { label: t("subtotal"), amount: amounts.subtotal },
            ...amounts.discounts.map(({ code, amount }) => ({
              label: code ? t("couponLine", { code }) : t("discount"),
              amount: -amount,
            })),
            amounts.delivery
              ? { label: t("delivery"), amount: amounts.delivery }
              : {
                  label: t("delivery"),
                  display: (
                    <span className="font-semibold text-status-success-text">{t("free")}</span>
                  ),
                },
            ...(amounts.fee
              ? [
                  {
                    label: t("paymentFee", { percent: amounts.fee.percent }),
                    amount: amounts.fee.amount,
                  },
                ]
              : []),
          ]}
          totalLabel={t("total")}
          total={amounts.total}
        >
          {/* Part of the total, not added to it. */}
          {amounts.vat.map((v) => (
            <p
              key={v.rate_pct}
              className="flex justify-between gap-3 text-caption text-fg-secondary"
            >
              <span>{t("vatIncluded", { rate: v.rate_pct })}</span>
              <span className="tabular-nums">{formatPrice(v.amount)}</span>
            </p>
          ))}
          {installations.length ? (
            <OrderInstallations list={installations} locale={locale} />
          ) : null}
        </OrderSummary>
      </div>

      {showroom ? (
        <section
          aria-labelledby="showroom"
          className="flex flex-col gap-3 rounded-card border border-line-default bg-surface-card p-6"
        >
          <h2 id="showroom" className="text-h3 text-fg-primary">
            {t("showroomTitle")}
          </h2>
          <p className="flex items-start gap-2 text-body text-fg-primary">
            <IconMapPin size={18} className="mt-0.5 shrink-0 text-brand-primary-text" />
            {showroom}
          </p>
          {hours.length ? (
            <div className="flex flex-col gap-1">
              <h3 className="text-body font-semibold text-fg-primary">{t("hours")}</h3>
              <dl className="grid max-w-80 grid-cols-2 gap-x-3 text-body text-fg-secondary">
                {hours.map((h) => (
                  <div key={h.day} className="contents">
                    <dt>{tDays(h.day as Weekday)}</dt>
                    <dd className="tabular-nums">
                      {h.closed ? t("closed") : formatHours(h.open ?? "", h.close ?? "", locale)}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-3">
            {hotline ? (
              <ButtonLink
                href={`tel:${hotline.replace(/[^\d+]/g, "")}`}
                variant="secondary"
                icon={<IconPhone size={16} />}
              >
                {t("call", { phone: hotline })}
              </ButtonLink>
            ) : null}
            {settings?.address?.maps_url ? (
              <ButtonLink
                href={settings.address.maps_url}
                variant="secondary"
                target="_blank"
                rel="noopener"
              >
                {t("directions")}
              </ButtonLink>
            ) : null}
          </div>
        </section>
      ) : null}
    </main>
  );
}
