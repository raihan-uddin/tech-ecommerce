"use client";

import { useLocale, useTranslations } from "next-intl";
import { localePath } from "../../i18n/alternates.ts";
import type { AlertOwn } from "../../lib/actions/demand.ts";
import { routes } from "../../lib/routes.ts";

/**
 * After a signed-in customer's alert: it goes to the account's email, not the one typed (issue
 * 1718), or it waits because that email is not confirmed (issue 1588) or its alert emails are
 * turned off. With the way to the account's email settings.
 */
export function AlertOwnNote({ own }: { own: AlertOwn }) {
  const t = useTranslations("stock");
  const locale = useLocale() as "en" | "bn";
  return (
    <span data-testid="alert-own" className="wrap-anywhere">
      {own === "unconfirmed"
        ? t("alertUnconfirmed")
        : own === "off"
          ? t("alertOff")
          : t("alertTo", { email: own.to })}{" "}
      <a
        href={localePath(routes.accountProfile, locale)}
        className="font-semibold text-brand-primary-text underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        {t("alertAccountLink")}
      </a>
    </span>
  );
}

/** The alert was taken, but no email goes out until the customer does something. */
export const alertWaits = (own: AlertOwn | undefined) => typeof own === "string";
