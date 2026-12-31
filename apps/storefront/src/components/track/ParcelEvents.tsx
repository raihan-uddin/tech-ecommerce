import { useTranslations, type Locale } from "next-intl";
import { formatDateTime, parcelEventsOf, type Shipment } from "../../lib/orders.ts";

/**
 * What our own team entered about a parcel (issue 483), newest first: a status with the branch,
 * and a note meant for the customer, as plain text. Shared by the guest lookup and the account.
 */
export function ParcelEvents({ shipment, locale }: { shipment: Shipment; locale: Locale }) {
  const t = useTranslations("account");
  const events = parcelEventsOf(shipment);
  if (!events.length) return null;
  return (
    <div data-testid="parcel-events" className="flex basis-full flex-col gap-1">
      <p className="text-caption font-semibold text-fg-secondary">{t("teamUpdates")}</p>
      <ul className="flex flex-col gap-1">
        {events.map((e, i) => (
          <li key={i} className="min-w-0 text-body text-fg-secondary">
            {e.status ? (
              <span className="font-semibold text-fg-primary">
                {[t(`parcelEvent.${e.status}`), e.branch].filter(Boolean).join(" · ")}
              </span>
            ) : null}
            {e.note ? <p className="whitespace-pre-line break-words">{e.note}</p> : null}
            <time dateTime={e.at} className="block text-caption">
              {formatDateTime(e.at, locale)}
            </time>
          </li>
        ))}
      </ul>
    </div>
  );
}
