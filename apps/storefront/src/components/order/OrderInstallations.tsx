import { formatPrice } from "@technova/ui";
import type { Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import type { OrderInstallation } from "../../lib/builder/cart-package.ts";

/**
 * Under an order's total (issue 2106): the installation of each builder package, in the cart's
 * words. It is paid when the shop installs, so it is in no amount above it.
 */
export async function OrderInstallations({
  list,
  locale,
}: {
  list: OrderInstallation[];
  locale: Locale;
}) {
  const [t, tBuilder] = await Promise.all([
    getTranslations({ locale, namespace: "cart" }),
    getTranslations({ locale, namespace: "builder" }),
  ]);
  return (
    <ul
      data-testid="order-installations"
      className="flex flex-col gap-3 border-t border-line-default pt-3 text-caption text-fg-secondary"
    >
      {list.map((p) => (
        <li key={p.id} className="flex flex-col gap-0.5">
          <span>{p.label[locale]}</span>
          {p.price === "paid_there" ? (
            <>
              <span className="flex justify-between gap-3 text-body text-fg-primary">
                <span>{t("packageInstallation")}</span>
                {p.amount ? <span className="tabular-nums">{formatPrice(p.amount)}</span> : null}
              </span>
              <span>{t("packageInstallationNote")}</span>
            </>
          ) : (
            <span className="text-body text-fg-primary">
              {tBuilder(p.price === "phone" ? "installationPhone" : "installationSurvey")}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
