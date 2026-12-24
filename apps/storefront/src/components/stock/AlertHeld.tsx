"use client";

import { useLocale, useTranslations } from "next-intl";
import { localePath } from "../../i18n/alternates.ts";
import { routes } from "../../lib/routes.ts";

/**
 * A signed-in customer's alert whose address is not the account's confirmed email (issue 1588):
 * the backend keeps it but does not send it yet. Says so, with the way to the account's email.
 */
export function AlertHeld() {
  const t = useTranslations("stock");
  const locale = useLocale() as "en" | "bn";
  return (
    <span data-testid="alert-held">
      {t("alertHeld")}{" "}
      <a
        href={localePath(routes.accountProfile, locale)}
        className="font-semibold text-brand-primary-text underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        {t("alertHeldLink")}
      </a>
    </span>
  );
}
