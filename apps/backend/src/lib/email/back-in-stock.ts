import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, ProductStatus } from "@medusajs/framework/utils";
import { DEMAND_MODULE } from "../../modules/demand";
import type DemandModuleService from "../../modules/demand/service";
import { CURRENCY } from "../seed-store";
import { linkLocale } from "../bangla-site";
import { storeInfo, type StockAlertRef } from "./order-emails";
import { BACK_IN_STOCK, type BackInStockData } from "./templates";
import { NO_VARIANT } from "./order-edit";

// Back-in-stock email of a "notify me" sign-up (#496). The notification row stores the alert id
// only; the product name, price and link are read when the email is sent (first try or a retry).

type Variant = {
  title?: string | null;
  product?: { title: string; handle: string; status: string } | null;
  prices?: { amount?: unknown; currency_code?: string; price_list_id?: string | null }[];
  price_info?: { call_for_price?: boolean | null } | null;
};

export async function backInStockData(
  container: MedusaContainer,
  ref: Partial<StockAlertRef> | null | undefined,
): Promise<BackInStockData> {
  if (!ref?.stock_alert_id) throw new Error("Email has no stock_alert_id");
  const [alert] = await container
    .resolve<DemandModuleService>(DEMAND_MODULE)
    .listStockAlerts({ id: ref.stock_alert_id, status: "sending" }, { take: 1 });
  // Cancelled by staff or already settled: nothing to send.
  if (!alert) throw new Error(`Stock alert ${ref.stock_alert_id} is not waiting to be sent`);
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_variant",
    fields: [
      "title",
      "product.title",
      "product.handle",
      "product.status",
      "prices.amount",
      "prices.currency_code",
      "prices.price_list_id",
      "price_info.call_for_price",
    ],
    filters: { id: alert.variant_id },
  });
  const v = data[0] as Variant | undefined;
  if (!v?.product || v.product.status !== ProductStatus.PUBLISHED) {
    throw new Error(`Stock alert ${alert.id}: the product is not published`);
  }
  // Same price rule as the search index: the base price in the store currency, never a list price.
  const amounts = (v.prices ?? [])
    .filter((p) => !p.price_list_id && p.currency_code === CURRENCY)
    .map((p) => Number(p.amount))
    .filter((n) => Number.isFinite(n));
  const locale = alert.locale === "bn" ? "bn" : "en";
  const store = await storeInfo(container, locale);
  return {
    locale,
    store,
    product: {
      title: [v.product.title, v.title && !NO_VARIANT.has(v.title) ? v.title : null]
        .filter(Boolean)
        .join(" · "),
      price: v.price_info?.call_for_price || !amounts.length ? null : Math.min(...amounts),
      // No /bn link while the Bangla site is off (issue 1435).
      url: `${store.url}${(await linkLocale(container, locale)) === "bn" ? "/bn" : ""}/${v.product.handle}`,
    },
  };
}

/**
 * The email's idempotency key. A re-armed alert (issue 857) gets a new key: the old one was
 * already sent or failed, and Medusa never sends a key twice.
 */
export const backInStockKey = (alert: { id: string; rearm_count: number }) =>
  `${BACK_IN_STOCK}:${alert.id}${alert.rearm_count ? `:${alert.rearm_count}` : ""}`;

/**
 * Ends a `sending` alert: `notified` once the email is out, `failed` after the last retry,
 * `cancelled` when the address stopped alert emails in between (issue 1718).
 */
export async function settleStockAlert(
  container: MedusaContainer,
  id: string,
  status: "notified" | "failed" | "cancelled",
) {
  const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
  const data = { status, ...(status === "notified" && { notified_at: new Date() }) };
  const [alert] = await demand.listStockAlerts(
    { id, status: "sending" },
    { select: ["variant_id", "email"], take: 1 },
  );
  if (!alert) return;
  // The rows sent with it (same product and address, issue 1095) share its outcome.
  await demand.updateStockAlerts({
    selector: { variant_id: alert.variant_id, email: alert.email, status: "sending" },
    data,
  });
}
