import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { redirect } from "next/navigation";
import { CheckoutSteps } from "../../../../components/cart/CheckoutSteps.tsx";
import { CheckoutForm } from "../../../../components/checkout/CheckoutForm.tsx";
import { getCart } from "../../../../lib/cart.ts";
import { toCartView } from "../../../../lib/cart-view.ts";
import { href } from "../../../../lib/catalog/categories.ts";
import { getPaymentMethods, listShippingChoices } from "../../../../lib/checkout-data.ts";
import { hasContentPage } from "../../../../lib/content.ts";
import { DELIVERY_DHAKA, DELIVERY_OUTSIDE } from "../../../../lib/checkout.ts";
import { addressLine, getBusinessSettings } from "../../../../lib/data/settings.ts";
import { routes } from "../../../../lib/routes.ts";

// Checkout /checkout (#204-#209; T-07 198:7688, M08 30:15107, M40 171:1251). Guest checkout at
// launch. Delivery fees and payment methods are read live for this cart (never hard-coded).

type Props = PageProps<"/[locale]/checkout">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "checkout" });
  return { title: t("title") };
}

export default async function CheckoutPage({ params }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const raw = await getCart();
  if (!raw?.items?.length) redirect(href(routes.cart, locale));
  const cart = toCartView(raw);
  const [t, tCart, choices, payment, settings] = await Promise.all([
    getTranslations({ locale, namespace: "checkout" }),
    getTranslations({ locale, namespace: "cart" }),
    listShippingChoices(cart.id),
    getPaymentMethods(cart.id),
    getBusinessSettings(),
  ]);
  const inside = choices.find((c) => c.code === DELIVERY_DHAKA);
  const outside = choices.find((c) => c.code === DELIVERY_OUTSIDE);

  return (
    <main id="main" className="mx-auto flex w-full max-w-page flex-col gap-5 px-gutter py-5">
      <h1 className="text-h2 text-fg-primary">{t("title")}</h1>
      <CheckoutSteps
        label={tCart("steps")}
        steps={[tCart("stepCart"), tCart("stepCheckout"), tCart("stepDone")]}
        current={1}
      />
      <CheckoutForm
        locale={locale}
        items={cart.items}
        count={cart.count}
        subtotal={cart.subtotal}
        delivery={inside && outside ? { inside, outside } : undefined}
        pickups={choices.filter((c) => c.pickup)}
        pickupAddress={settings ? addressLine(settings, locale) : undefined}
        payment={{
          delivery: payment.by_shipping.delivery[0]?.code,
          pickup: payment.by_shipping.pickup[0]?.code,
        }}
        legalPages={{
          terms: hasContentPage("terms", locale),
          privacy: hasContentPage("privacy", locale),
        }}
      />
    </main>
  );
}
