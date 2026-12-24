import { formatPrice } from "@technova/ui";
import type { Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { orderInstallations } from "../../lib/builder/cart-package.ts";

/**
 * Under an order's total (issue 2106): what the installation of each builder package costs, as
 * the customer confirmed it when ordering. Paid when the shop installs, so it stands outside the
 * total. Nothing for an order from before the amount was kept, or without a package.
 */
export async function OrderInstallations({
  items,
  locale,
}: {
  items: readonly { metadata?: Record<string, unknown> | null }[] | null | undefined;
  locale: Locale;
}) {
  const list = orderInstallations(items ?? []);
  if (!list.length) return null;
  const [t, tBuilder] = await Promise.all([
    getTranslations({ locale, namespace: "cart" }),
    getTranslations({ locale, namespace: "builder" }),
  ]);
  return (
    <ul data-testid="order-installations" className="flex flex-col gap-2 text-body">
      {list.map((p) => (
        <li key={p.id} className="flex flex-col gap-0.5">
          <span className="text-caption text-fg-secondary">
            {locale === "bn" ? p.label.bn || p.label.en : p.label.en}
          </span>
          {p.shown === "phone" ? (
            <span className="text-fg-primary">{tBuilder("installationPhone")}</span>
          ) : p.shown === "survey" ? (
            <span className="text-fg-primary">{tBuilder("installationSurvey")}</span>
          ) : p.shown === "self" ? (
            <span className="text-fg-primary">{tBuilder("installationSelf")}</span>
          ) : (
            <>
              <span className="flex justify-between gap-4 text-fg-primary">
                <span>{t("packageInstallation")}</span>
                <span className="tabular-nums">{formatPrice(p.shown.amount)}</span>
              </span>
              <span className="text-caption text-fg-secondary">{t("packageInstallationNote")}</span>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}
