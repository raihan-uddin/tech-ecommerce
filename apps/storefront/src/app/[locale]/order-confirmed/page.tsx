import { ButtonLink, cx, EmptyState, formatPrice, OrderSummary } from "@technova/ui";
import { IconCheck, IconMapPin, IconPhone } from "@technova/ui/icons";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import type { ReactNode } from "react";
import { currentCustomer } from "../../../lib/account.ts";
import { storedAddressText } from "../../../lib/addresses.ts";
import { href } from "../../../lib/catalog/categories.ts";
import { addressLine, getBusinessSettings, type Weekday } from "../../../lib/data/settings.ts";
import { getPlacedOrder, paidOnline } from "../../../lib/order.ts";
import { routes } from "../../../lib/routes.ts";

// Order confirmation /order-confirmed (#233, #916; F-20 252:47189, M09 30:15163). The order comes
// from the httpOnly cookie set when it was placed (lib/order.ts). No fake estimated delivery date
// is shown; Download Invoice (PDF) renders only for signed-in customers who can fetch
// /api/account/orders/:id/invoice.

type Props = PageProps<"/[locale]/order-confirmed">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "order" });
  return { title: t("title"), robots: { index: false, follow: false } };
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-fg-secondary">{label}</dt>
      <dd className="text-right font-semibold text-fg-primary">{children}</dd>
    </div>
  );
}

export default async function OrderConfirmedPage({ params }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const [t, tDays, placed, settings, customer] = await Promise.all([
    getTranslations({ locale, namespace: "order" }),
    getTranslations({ locale, namespace: "days" }),
    getPlacedOrder(),
    getBusinessSettings(),
    currentCustomer(),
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

  const { order, pickup } = placed;
  const paid = paidOnline(order);
  const a = order.shipping_address;
  const phone = a?.phone ?? "";
  const shipping = order.shipping_total ?? 0;
  const showroom = settings ? addressLine(settings, locale) : undefined;
  const hours = settings?.opening_hours ?? [];
  const hotline = settings?.hotline;
  const address = a ? storedAddressText(a, locale) : "";
  const trackerSteps = [
    t("stepPlaced"),
    t("stepConfirmed"),
    t("stepPacked"),
    t("stepShipped"),
    t("stepDelivered"),
  ];

  return (
    <main id="main" className="mx-auto flex max-w-page flex-col gap-6 px-gutter py-6 pb-12">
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
          {paid
            ? t("paidText", { amount: formatPrice(order.total) })
            : pickup
              ? t("showroomPay", { amount: formatPrice(order.total) })
              : t("codPay", { amount: formatPrice(order.total) })}
        </p>

        {/* F-20 (252:47206): five-step status tracker, 32 px circles, 110x2 desktop connectors. */}
        <ol
          aria-label={t("trackerLabel")}
          data-testid="order-tracker"
          className="my-2 flex w-full items-start justify-center md:w-fit"
        >
          {trackerSteps.map((step, i) => (
            <li
              key={step}
              aria-current={i === 0 ? "step" : undefined}
              className="flex flex-1 items-start last:flex-none md:flex-none"
            >
              <div className="flex flex-col items-center gap-1.5">
                <span
                  aria-hidden
                  className={cx(
                    "flex size-8 shrink-0 items-center justify-center rounded-full text-caption font-semibold",
                    i === 0
                      ? "bg-status-success text-status-on-success"
                      : "border border-line-strong bg-surface-card text-fg-muted",
                  )}
                >
                  {i === 0 ? <IconCheck size={16} /> : i + 1}
                </span>
                <span
                  className={cx(
                    "text-caption whitespace-nowrap",
                    i === 0 ? "font-semibold text-fg-primary" : "text-fg-muted",
                  )}
                >
                  {step}
                </span>
              </div>
              {i < trackerSteps.length - 1 ? (
                <span
                  aria-hidden
                  className="mt-4 h-0.5 min-w-2 flex-1 bg-line-default md:w-27.5 md:flex-none"
                />
              ) : null}
            </li>
          ))}
        </ol>

        <p className="max-w-prose text-body text-fg-secondary">
          {pickup ? t("pickupCall", { phone }) : t("codCall", { phone })}
          {order.email ? <> {t("emailSent", { email: order.email })}</> : null}
        </p>

        <div className="mt-2 flex w-full flex-col items-center justify-center gap-3 md:w-auto md:flex-row">
          <ButtonLink
            href={href(routes.trackOrder, locale)}
            size="lg"
            className="w-full md:w-auto md:min-w-32.25"
          >
            {t("trackOrder")}
          </ButtonLink>
          {customer ? (
            <ButtonLink
              href={`/api/account/orders/${encodeURIComponent(order.id)}/invoice?locale=${locale}`}
              variant="secondary"
              size="lg"
              download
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
            { label: t("subtotal"), amount: order.item_total ?? order.total - shipping },
            shipping
              ? { label: t("delivery"), amount: shipping }
              : {
                  label: t("delivery"),
                  display: (
                    <span className="font-semibold text-status-success-text">{t("free")}</span>
                  ),
                },
          ]}
          totalLabel={t("total")}
          total={order.total}
        />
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
                      {h.closed ? t("closed") : `${h.open ?? ""}–${h.close ?? ""}`}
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
