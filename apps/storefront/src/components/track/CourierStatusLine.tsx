import { useTranslations, type Locale } from "next-intl";
import { courierStatusOf, formatDateTime, type Shipment } from "../../lib/orders.ts";

/**
 * What the courier last reported for a parcel (issue 1619), on its own line under the parcel;
 * nothing for a parcel booked by hand. Shared by the guest lookup and the account order page.
 */
export function CourierStatusLine({ shipment, locale }: { shipment: Shipment; locale: Locale }) {
  const t = useTranslations("account");
  const courier = courierStatusOf(shipment);
  if (!courier) return null;
  return (
    <span data-testid="courier-status" className="basis-full">
      {t("courierStatusLine", { status: t(`courierStatus.${courier.status}`) })}
      {courier.at ? (
        <>
          {" · "}
          <time dateTime={courier.at}>
            {t("courierStatusAt", { time: formatDateTime(courier.at, locale) })}
          </time>
        </>
      ) : null}
    </span>
  );
}
