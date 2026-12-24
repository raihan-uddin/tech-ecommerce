import { formatDate } from "@technova/ui";
import { useTranslations, type Locale } from "next-intl";
import type { OrderReturn } from "../../lib/orders.ts";

/**
 * How each return of an order stands (issue 230), on the account order page and in the guest
 * lookup, which passes the RETURN_STATE_MESSAGE_KEYS of "returnRequest" to its provider. The texts
 * never word a request as an approval and promise no money and no date: staff decide both.
 */
export function ReturnStates({ returns, locale }: { returns: OrderReturn[]; locale: Locale }) {
  const t = useTranslations("returnRequest");
  if (!returns.length) return null;
  return (
    <ul data-testid="return-states" className="flex flex-col gap-3">
      {returns.map((r) => (
        <li key={r.begun_at} className="text-body text-fg-secondary">
          <span className="block font-semibold text-fg-primary">
            {t("begun", { date: formatDate(r.begun_at, locale) })}
          </span>
          {t(`state.${r.state}`)}
        </li>
      ))}
    </ul>
  );
}
