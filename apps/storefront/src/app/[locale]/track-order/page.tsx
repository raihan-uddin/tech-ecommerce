import { cx } from "@technova/ui";
import { NextIntlClientProvider, type Locale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { contentRoute } from "../../../components/content/ContentPage.tsx";
import { SignedIn } from "../../../components/shell/SignedIn.tsx";
import { TrackOrderForm } from "../../../components/track/TrackOrderForm.tsx";
import { localePath } from "../../../i18n/alternates.ts";
import { getBusinessSettings } from "../../../lib/data/settings.ts";
import { RETURN_STATE_MESSAGE_KEYS, TRACKING_MESSAGE_KEYS } from "../../../lib/orders.ts";
import { accountsLive, routes } from "../../../lib/routes.ts";

// /track-order (252:51403): one centred card, no content-page sidebar and no help article.
// Metadata follows the client's Markdown (title, indexability) where the locale has it, and the
// message strings where it has not: the form and the result are translated either way.
// A CMS draft does not remove the form (issue 530).

export const revalidate = 600;

const { generateMetadata } = contentRoute("track-order");
export { generateMetadata };

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

export default async function TrackOrderPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const [tAccount, messages, settings] = await Promise.all([
    getTranslations({ locale, namespace: "account" }),
    getMessages({ locale }),
    getBusinessSettings(),
  ]);

  return (
    <main
      id="main"
      className="mx-auto flex w-full max-w-page flex-col items-center px-gutter pt-12 pb-16"
    >
      <NextIntlClientProvider
        messages={{
          track: messages.track,
          turnstile: messages.turnstile,
          cancelOrder: messages.cancelOrder,
          exchange: messages.exchange,
          account: Object.fromEntries(
            TRACKING_MESSAGE_KEYS.map((k) => [k, messages.account[k]]),
          ) as unknown as typeof messages.account,
          returnRequest: Object.fromEntries(
            RETURN_STATE_MESSAGE_KEYS.map((k) => [k, messages.returnRequest[k]]),
          ) as unknown as typeof messages.returnRequest,
        }}
      >
        <TrackOrderForm
          hotline={settings?.hotline?.trim() || undefined}
          contactHref={localePath(routes.contact, locale)}
        />
      </NextIntlClientProvider>
      {accountsLive ? (
        // Only for a visitor who is not signed in; the cached page is the same for everybody.
        <SignedIn
          yes={null}
          no={
            <p
              data-testid="track-sign-in"
              className="mt-6 max-w-track text-center text-body text-fg-secondary"
            >
              {tAccount("seeOrdersText")}{" "}
              <a
                href={localePath(routes.accountOrders, locale)}
                className={cx("rounded-xs font-semibold text-brand-primary-text underline", focus)}
              >
                {tAccount("seeOrders")}
              </a>
            </p>
          }
        />
      ) : null}
    </main>
  );
}
