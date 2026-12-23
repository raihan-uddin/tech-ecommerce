"use client";

import { cx } from "@technova/ui";
import { useLocale, useTranslations } from "next-intl";
import { useActionState } from "react";
import { localePath } from "../../i18n/alternates.ts";
import { emailBuilderQuote, type EmailQuoteState } from "../../lib/actions/builder-account.ts";
import { encodeState, type BuilderState } from "../../lib/builder/state.ts";
import { routes } from "../../lib/routes.ts";
import { PendingSubmit } from "../account/PendingSubmit.tsx";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * "Email me this quote" next to the PDF quote (P-04 226:7790, issue 603; owner, 23 Dec 2026):
 * signed-in customers only, sent to their own account email. Signed out, a sign-in link that
 * comes back to this same package (as Save does). After sending, a status line names the address
 * masked by the backend. A double click sends once (PendingSubmit).
 */
export function EmailQuote({ state, signedIn }: { state: BuilderState; signedIn: boolean }) {
  const t = useTranslations("builder");
  const locale = useLocale() as "en" | "bn";
  const [sent, action] = useActionState<EmailQuoteState, FormData>(emailBuilderQuote, {
    status: "idle",
  });
  const p = encodeState(state);
  const link = cx("font-semibold text-brand-primary-text underline", focus);
  if (!signedIn) {
    const next = `${localePath(`${routes.builder}/cctv`, locale)}?p=${p}`;
    return (
      <a
        href={`${localePath(routes.login, locale)}?next=${encodeURIComponent(next)}`}
        data-testid="email-quote-sign-in"
        className={cx("self-center rounded-xs text-body", link)}
      >
        {t("emailQuoteSignIn")}
      </a>
    );
  }
  return (
    <form action={action} data-testid="email-quote" className="flex w-full flex-col gap-2">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="p" value={p} />
      <PendingSubmit variant="secondary">{t("emailQuote")}</PendingSubmit>
      <p
        role="status"
        data-testid="email-quote-status"
        className={cx(
          "text-caption empty:hidden",
          sent.status === "sent" ? "text-fg-primary" : "text-status-danger-text",
        )}
      >
        {sent.status === "sent" ? (
          t("emailQuoteSent", { to: sent.to })
        ) : sent.status === "no_email" ? (
          <>
            {t("emailQuoteNoEmail")}{" "}
            <a href={localePath(routes.accountProfile, locale)} className={link}>
              {t("emailQuoteNoEmailLink")}
            </a>
          </>
        ) : sent.status === "limit" ? (
          t("emailQuoteLimit")
        ) : sent.status === "not_ready" ? (
          t("emailQuoteNotReady")
        ) : sent.status === "error" ? (
          t("emailQuoteError")
        ) : null}
      </p>
    </form>
  );
}
