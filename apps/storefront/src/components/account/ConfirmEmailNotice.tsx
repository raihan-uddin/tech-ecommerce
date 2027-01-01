import { Alert } from "@technova/ui";
import { NextIntlClientProvider, type Locale } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import { localePath } from "../../i18n/alternates.ts";
import { emailConfirmation } from "../../lib/email-confirmation.ts";
import { SendConfirmLink } from "./SendConfirmLink.tsx";

/**
 * Account pages: a quiet notice while the account's email is not confirmed (issue 1588), with a
 * button that sends the link again. Nothing for an account without an email, a confirmed one, or
 * when the flag cannot be read. `path`: this page, without the locale.
 * `orders` (My Orders, issue 2112): until the email is confirmed from inside the account, the
 * notice says how earlier orders are added, with a button that sends the link.
 */
export async function ConfirmEmailNotice({
  locale,
  path,
  orders = false,
}: {
  locale: Locale;
  path: string;
  orders?: boolean;
}) {
  const own = await emailConfirmation();
  if (!own?.email || (orders ? own.holder : own.confirmed)) return null;
  const [t, messages] = await Promise.all([
    getTranslations({ locale, namespace: "confirmEmail" }),
    getMessages({ locale }),
  ]);
  return (
    <Alert
      variant="info"
      title={t(orders ? "ordersTitle" : "noticeTitle")}
      data-testid="confirm-email-notice"
    >
      <div className="flex flex-col gap-3">
        <p className="wrap-anywhere">
          {t(orders ? "ordersNotice" : "notice", { email: own.email })}
        </p>
        <NextIntlClientProvider messages={{ confirmEmail: messages.confirmEmail }}>
          <SendConfirmLink next={localePath(path, locale)} label={orders ? "send" : "sendAgain"} />
        </NextIntlClientProvider>
      </div>
    </Alert>
  );
}
