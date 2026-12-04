import { cx } from "@technova/ui";
import { NextIntlClientProvider, type Locale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { permanentRedirect } from "next/navigation";
import { contentRoute } from "../../../components/content/ContentPage.tsx";
import { TrackOrderForm } from "../../../components/track/TrackOrderForm.tsx";
import { localePath } from "../../../i18n/alternates.ts";
import { getContentDoc } from "../../../lib/content.ts";
import { TRACKING_MESSAGE_KEYS } from "../../../lib/orders.ts";
import { accountsLive, routes } from "../../../lib/routes.ts";

// /track-order (252:51403): one centred card, no content-page sidebar and no help article.
// Metadata still follows the client's Markdown (title, indexability, Bangla fallback).

const { generateMetadata } = contentRoute("track-order");
export { generateMetadata };

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

export default async function TrackOrderPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = (await params).locale as Locale;
  // Not translated yet: the English page (lead rule, 3 Dec 2026). The lookup itself needs no copy.
  if (
    locale !== "en" &&
    !getContentDoc("track-order", locale) &&
    getContentDoc("track-order", "en")
  ) {
    permanentRedirect(localePath(routes.trackOrder, "en"));
  }
  setRequestLocale(locale);
  const [tAccount, messages] = await Promise.all([
    getTranslations({ locale, namespace: "account" }),
    getMessages({ locale }),
  ]);

  return (
    <main
      id="main"
      className="mx-auto flex w-full max-w-page flex-col items-center px-gutter pt-12 pb-16"
    >
      <NextIntlClientProvider
        messages={{
          track: messages.track,
          account: Object.fromEntries(
            TRACKING_MESSAGE_KEYS.map((k) => [k, messages.account[k]]),
          ) as unknown as typeof messages.account,
        }}
      >
        <TrackOrderForm />
      </NextIntlClientProvider>
      {accountsLive ? (
        <p className="mt-6 max-w-track text-center text-body text-fg-secondary">
          {tAccount("seeOrdersText")}{" "}
          <a
            href={localePath(routes.accountOrders, locale)}
            className={cx("rounded-xs font-semibold text-brand-primary-text underline", focus)}
          >
            {tAccount("seeOrders")}
          </a>
        </p>
      ) : null}
    </main>
  );
}
