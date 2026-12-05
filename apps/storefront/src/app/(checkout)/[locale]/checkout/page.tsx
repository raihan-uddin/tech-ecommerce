import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { redirect } from "next/navigation";
import { CheckoutSteps } from "../../../../components/cart/CheckoutSteps.tsx";
import {
  CheckoutForm,
  type CheckoutDefaults,
} from "../../../../components/checkout/CheckoutForm.tsx";
import { currentCustomer, listAddresses } from "../../../../lib/account.ts";
import { getCart } from "../../../../lib/cart.ts";
import { toCartView } from "../../../../lib/cart-view.ts";
import { href } from "../../../../lib/catalog/categories.ts";
import { getPaymentMethods, listShippingChoices } from "../../../../lib/checkout-data.ts";
import { hasContentPage } from "../../../../lib/content.ts";
import { DELIVERY_DHAKA, DELIVERY_OUTSIDE, isPaymentCode } from "../../../../lib/checkout.ts";
import {
  addressLine,
  getBusinessSettings,
  getStorefrontSettings,
} from "../../../../lib/data/settings.ts";
import { routes } from "../../../../lib/routes.ts";
import { vatNote } from "../../../../lib/vat.ts";

// Checkout /checkout (#204-#209; T-07 198:7688, M08 30:15107, M40 171:1251). Guests can check
// out; a signed-in customer's details and default saved address are filled in (#222). Delivery
// fees and payment methods are read live for this cart (never hard-coded).

/** Starting values for a signed-in customer: their default address, else just name and number. */
async function customerDefaults(locale: Locale): Promise<CheckoutDefaults | undefined> {
  const customer = await currentCustomer();
  if (!customer) return undefined;
  const saved = (await listAddresses(locale, routes.checkout)).find((a) => a.isDefault);
  return {
    name: saved?.name || [customer.first_name, customer.last_name].filter(Boolean).join(" "),
    phone: saved?.phone || (customer.phone ?? ""),
    email: customer.email ?? "",
    ...(saved?.division && saved.district
      ? {
          address: {
            division: saved.division,
            district: saved.district,
            area: saved.area,
            line: saved.line,
          },
        }
      : {}),
  };
}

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
  const [t, tCart, tCommon, choices, payment, settings, storefront, defaults] = await Promise.all([
    getTranslations({ locale, namespace: "checkout" }),
    getTranslations({ locale, namespace: "cart" }),
    getTranslations({ locale, namespace: "common" }),
    listShippingChoices(cart.id),
    getPaymentMethods(cart.id),
    getBusinessSettings(),
    getStorefrontSettings(),
    customerDefaults(locale),
  ]);
  const inside = choices.find((c) => c.code === DELIVERY_DHAKA);
  const outside = choices.find((c) => c.code === DELIVERY_OUTSIDE);
  const vat = vatNote(storefront?.tax);

  return (
    <main id="main" className="mx-auto flex w-full max-w-page flex-col gap-5 px-gutter py-5">
      <h1 className="text-h2 text-fg-primary">{t("title")}</h1>
      <CheckoutSteps
        label={tCart("steps")}
        steps={[tCart("stepCart"), tCart("stepCheckout"), tCart("stepPayment"), tCart("stepDone")]}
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
          delivery: payment.by_shipping.delivery.map((m) => m.code).filter(isPaymentCode),
          pickup: payment.by_shipping.pickup.map((m) => m.code).filter(isPaymentCode),
        }}
        defaults={defaults}
        vatNote={vat ? tCommon(vat.key, { rate: vat.rate }) : undefined}
        legalPages={{
          terms: hasContentPage("terms", locale),
          privacy: hasContentPage("privacy", locale),
        }}
      />
    </main>
  );
}
