import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { PaymentReturn } from "../../../../../../components/checkout/PaymentReturn.tsx";

// Back from a payment gateway (#210, #512; F-19e 252:46368 "Processing / Verifying"). The page
// itself decides nothing and reads nothing from the URL: the browser asks the server to confirm
// this shopper's own cart (confirmPayment), then goes to the order confirmation or shows why not.

type Props = PageProps<"/[locale]/checkout/payment/return">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "checkout" });
  return { title: t("payTitle") };
}

export default async function PaymentReturnPage({ params }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  return (
    <main id="main" className="mx-auto flex w-full max-w-page flex-col gap-5 px-gutter py-8">
      <PaymentReturn locale={locale} />
    </main>
  );
}
