import { Breadcrumb } from "@technova/ui";
import { IconLock, IconUser } from "@technova/ui/icons";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { redirect } from "next/navigation";
import { DropQueryParam } from "../../../../components/DropQueryParam.tsx";
import { CheckoutSteps } from "../../../../components/cart/CheckoutSteps.tsx";
import { CheckoutHeader } from "../../../../components/checkout/CheckoutHeader.tsx";
import {
  CheckoutForm,
  type CheckoutDefaults,
} from "../../../../components/checkout/CheckoutForm.tsx";
import { OpenPayment } from "../../../../components/checkout/OpenPayment.tsx";
import { currentCustomer, listAddresses } from "../../../../lib/account.ts";
import { groupCartLines } from "../../../../lib/builder/cart-package.ts";
import { packageInstallations } from "../../../../lib/builder/server.ts";
import { pageCart } from "../../../../lib/cart.ts";
import { toCartView } from "../../../../lib/cart-view.ts";
import { href } from "../../../../lib/catalog/categories.ts";
import {
  askOpenPayment,
  getPaymentMethods,
  listShippingChoices,
  paymentOptions,
  withoutFailedPaymentFee,
} from "../../../../lib/checkout-data.ts";
import { hasContentPage, type ContentSlug } from "../../../../lib/content.ts";
import { unpublishedPages } from "../../../../lib/data/cms-pages.ts";
import {
  checkoutHelp,
  DELIVERY_DHAKA,
  DELIVERY_OUTSIDE,
  failedCheckoutDefaults,
  failedPayment,
  gatewayPayment,
  gatewaySession,
  openPaymentUrl,
} from "../../../../lib/checkout.ts";
import {
  addressLine,
  getBusinessSettings,
  getStorefrontSettings,
} from "../../../../lib/data/settings.ts";
import { accountsLive, routes } from "../../../../lib/routes.ts";
import { hoursSummary } from "../../../../lib/showrooms.ts";
import { currentTheme } from "../../../../lib/theme-preview.ts";
import { vatNote } from "../../../../lib/vat.ts";

// Checkout /checkout (#204-#209, #913; T-07 198:7688, M08 30:15107, TT-04 259:35018). Guests can
// check out; a signed-in customer's details and default saved address are filled in (#222).
// Delivery fees and payment methods are read live for this cart (never hard-coded).

/** Starting values for a signed-in customer: their default address, else just name and number. */
async function customerDefaults(
  locale: Locale,
): Promise<{ signedIn: boolean; defaults?: CheckoutDefaults }> {
  const customer = await currentCustomer();
  if (!customer) return { signedIn: false };
  const saved = (await listAddresses(locale, routes.checkout)).find((a) => a.isDefault);
  return {
    signedIn: true,
    defaults: {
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
    },
  };
}

type Props = PageProps<"/[locale]/checkout">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "checkout" });
  return { title: t("title"), description: t("description") };
}

export default async function CheckoutPage({ params, searchParams }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  let loaded = await pageCart(locale, "checkout");
  if (!loaded?.items?.length) redirect(href(routes.cart, locale));
  // Asked before the shopper is offered to pay it. Paid or over: the return page places the order
  // and shows it, or says what is wrong.
  // One that failed is asked about too: it is open again unless it still failed (issue 2101).
  const before = gatewayPayment(loaded);
  const answer = before ? await askOpenPayment(loaded.id) : null;
  if (before === "failed") {
    loaded = await pageCart(locale, "checkout", true);
    if (!loaded?.items?.length) redirect(href(routes.cart, locale));
  }
  // Read before the failed payment's fee line (and with it the session) goes (issue 494).
  const failed = gatewayPayment(loaded) === "failed";
  // Money came for this cart and staff decide about it: the return page says so, and the form does
  // not ask for a second payment (issue 2267).
  if (answer === "held" || (failed && answer === "unknown" && gatewaySession(loaded)?.needsCheck)) {
    redirect(href(routes.paymentReturn, locale));
  }
  // Said once, on the way back from the gateway: a later visit is a normal checkout (issue 2265).
  const justFailed =
    failed && (await searchParams).payment === "failed" ? failedPayment(loaded) : undefined;
  const step = justFailed ? 2 : 1;
  const paying = gatewayPayment(loaded) === "pending";
  const asked = paying ? answer : null;
  if (asked === "settled") redirect(href(routes.paymentReturn, locale));
  // Only placing an order puts a delivery method on the cart, so the shopper filled the form in
  // for this cart before: a payment was refused or cancelled, or something had sold out.
  const typed = failed || !!loaded.shipping_methods?.length;
  // Not asked (no answer from the shop): the payment stays as it is.
  const raw = failed && answer === "unknown" ? loaded : await withoutFailedPaymentFee(loaded);
  const cart = toCartView(raw);
  const [
    t,
    tCart,
    tBuilder,
    tCommon,
    tCategory,
    tFooter,
    days,
    choices,
    payment,
    settings,
    storefront,
    account,
    installations,
  ] = await Promise.all([
    getTranslations({ locale, namespace: "checkout" }),
    getTranslations({ locale, namespace: "cart" }),
    getTranslations({ locale, namespace: "builder" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "category" }),
    getTranslations({ locale, namespace: "footer" }),
    getTranslations({ locale, namespace: "daysShort" }),
    listShippingChoices(cart.id),
    getPaymentMethods(cart.id, locale),
    getBusinessSettings(),
    getStorefrontSettings(),
    customerDefaults(locale),
    // A package priced by bands says its installation amount in the summary (issue 592).
    packageInstallations(groupCartLines(cart.items)),
  ]);
  // Store pickup switched off in Theme & layout (issue 1434): home delivery only. The backend
  // already leaves the published switch's pickup options out; this also follows a preview.
  const pickupOn = (await currentTheme()).flags.store_pickup;
  const inside = choices.find((c) => c.code === DELIVERY_DHAKA);
  const outside = choices.find((c) => c.code === DELIVERY_OUTSIDE);
  const vat = vatNote(storefront?.tax);
  const hidden = await unpublishedPages();
  const legalPage = (slug: ContentSlug) =>
    hidden.includes(slug) ? "words" : hasContentPage(slug, locale);
  const loginHref = `${href(routes.login, locale)}?next=${encodeURIComponent(href(routes.checkout, locale))}`;

  return (
    <>
      <CheckoutHeader locale={locale} step={step} />
      {justFailed ? <DropQueryParam name="payment" /> : null}
      <main
        id="main"
        className="mx-auto flex w-full max-w-page flex-col gap-4 px-gutter py-4 md:gap-5 md:py-5 md:max-lg:px-4.25"
      >
        <div className="hidden md:block">
          <Breadcrumb
            label={tCategory("breadcrumb")}
            items={[
              { label: tCommon("home"), href: href("/", locale) },
              { label: tCart("title"), href: href(routes.cart, locale) },
              { label: t("title") },
            ]}
          />
        </div>
        <h1 className="flex items-center gap-2 text-h3 text-fg-primary md:text-h2 lg:sr-only">
          <IconLock size={16} className="text-brand-primary-text md:hidden" />
          {t("title")}
        </h1>
        <div className="lg:hidden">
          <CheckoutSteps
            label={tCart("steps")}
            steps={[
              tCart("stepCart"),
              tCart("stepCheckout"),
              tCart("stepPayment"),
              tCart("stepDone"),
            ]}
            current={step}
            mobileChips
          />
        </div>
        {!paying && !account.signedIn && accountsLive ? (
          <div
            data-testid="returning-customer-banner"
            className="flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-lg border border-brand-primary-soft bg-brand-primary-soft px-4 py-2 text-body text-fg-primary"
          >
            <span className="flex items-center gap-2">
              <IconUser size={16} className="shrink-0 text-brand-primary-text" />
              <span>{t("returningCustomer")}</span>
            </span>
            <a
              href={loginHref}
              className="tap-target font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              {t("signIn")}
            </a>
          </div>
        ) : null}
        {asked ? (
          <OpenPayment
            locale={locale}
            asked={asked}
            url={openPaymentUrl(loaded)}
            phone={settings?.hotline}
          />
        ) : (
          <CheckoutForm
            locale={locale}
            items={cart.items}
            count={cart.count}
            subtotal={cart.subtotal}
            discount={cart.discount}
            coupon={cart.coupon}
            discounts={cart.discounts}
            delivery={inside || outside ? { inside, outside } : undefined}
            charged={
              cart.shippingOption && cart.shipping !== null
                ? { option: cart.shippingOption, amount: cart.shipping }
                : undefined
            }
            pickups={pickupOn ? choices.filter((c) => c.pickup) : []}
            pickupAddress={settings ? addressLine(settings, locale) : undefined}
            pickupHours={
              settings?.opening_hours
                ? hoursSummary(
                    settings.opening_hours,
                    (day) => days(day),
                    tFooter("closed"),
                    locale,
                  )
                : undefined
            }
            help={checkoutHelp(settings)}
            payment={{
              delivery: paymentOptions(payment.by_shipping.delivery),
              pickup: pickupOn ? paymentOptions(payment.by_shipping.pickup) : [],
            }}
            paymentFailed={justFailed}
            signedIn={account.signedIn}
            installationPhone={tBuilder("installationPhone")}
            packageInstallations={installations}
            // What the shopper typed for this cart comes first (it is read before a failed session
            // goes); a guest has nothing else.
            defaults={
              typed
                ? {
                    name: "",
                    phone: "",
                    email: "",
                    ...account.defaults,
                    ...failedCheckoutDefaults(loaded, choices),
                  }
                : account.defaults
            }
            vatNote={vat ? tCommon(vat.key, { rate: vat.rate }) : undefined}
            legalPages={{
              terms: legalPage("terms"),
              refund: legalPage("warranty"),
              privacy: legalPage("privacy"),
            }}
          />
        )}
      </main>
    </>
  );
}
