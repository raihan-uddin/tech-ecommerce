import { Alert, ButtonLink, EmptyState, formatPrice, OrderSummary } from "@technova/ui";
import { IconCheck, IconMapPin, IconPhone } from "@technova/ui/icons";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import type { ReactNode } from "react";
import { CheckoutSteps } from "../../../components/cart/CheckoutSteps.tsx";
import { storedAddressText } from "../../../lib/addresses.ts";
import { href } from "../../../lib/catalog/categories.ts";
import { addressLine, getBusinessSettings, type Weekday } from "../../../lib/data/settings.ts";
import { getPlacedOrder, paidOnline } from "../../../lib/order.ts";

// Order confirmation /order-confirmed (#233; F-20 252:47189, M09 30:15163). The order comes from
// the httpOnly cookie set when it was placed (lib/order.ts). Launch content: order number, what
// to pay and how (COD or at the showroom), the confirmation call, and the showroom address and
// hours from business settings. Points, referral, invoice and timeline are post-launch.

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
  const [t, tCart, tDays, placed, settings] = await Promise.all([
    getTranslations({ locale, namespace: "order" }),
    getTranslations({ locale, namespace: "cart" }),
    getTranslations({ locale, namespace: "days" }),
    getPlacedOrder(),
    getBusinessSettings(),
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

  return (
    <main id="main" className="mx-auto flex max-w-page flex-col gap-5 px-gutter py-5">
      <CheckoutSteps
        label={tCart("steps")}
        steps={[tCart("stepCart"), tCart("stepCheckout"), tCart("stepPayment"), tCart("stepDone")]}
        current={3}
      />

      <section className="flex flex-col items-center gap-3 rounded-card border border-line-default bg-surface-card px-5 py-8 text-center">
        <span
          aria-hidden
          className="flex size-16 items-center justify-center rounded-full bg-status-success text-status-on-success"
        >
          <IconCheck size={24} />
        </span>
        <h1 className="text-h1 text-fg-primary">{t("thanks", { name: a?.first_name ?? "" })}</h1>
        <p className="text-body-lg font-semibold text-fg-primary" data-testid="order-number">
          {t("number", { number: String(order.display_id) })}
        </p>
        <p className="max-w-prose text-body text-fg-secondary">
          {paid
            ? t("paidText", { amount: formatPrice(order.total) })
            : pickup
              ? t("showroomPay", { amount: formatPrice(order.total) })
              : t("codPay", { amount: formatPrice(order.total) })}
        </p>
        <Alert variant="info" className="max-w-prose text-left">
          {pickup ? t("pickupCall", { phone }) : t("codCall", { phone })}
          {order.email ? <> {t("emailSent", { email: order.email })}</> : null}
        </Alert>
        <ButtonLink href={href("/", locale)} variant="secondary" className="mt-2">
          {t("continue")}
        </ButtonLink>
      </section>

      <div className="grid grid-cols-1 items-start gap-5 md:grid-cols-2">
        <section className="flex flex-col gap-4 rounded-card border border-line-default bg-surface-card p-5">
          <h2 className="text-h3 text-fg-primary">{t("details")}</h2>
          <dl className="flex flex-col gap-2.5 text-body">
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
              : { label: t("delivery"), display: t("free") },
          ]}
          totalLabel={t("total")}
          total={order.total}
        />
      </div>

      {showroom ? (
        <section
          aria-labelledby="showroom"
          className="flex flex-col gap-3 rounded-card border border-line-default bg-surface-card p-5"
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
