import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, ProductStatus } from "@medusajs/framework/utils";
import { DEMAND_MODULE } from "../../modules/demand";
import type DemandModuleService from "../../modules/demand/service";
import { currentPrices } from "../price-history";
import { linkLocale } from "../bangla-site";
import { storeInfo, type PriceAlertRef } from "./order-emails";
import type { PriceDropData } from "./templates";
import { NO_VARIANT } from "./order-edit";

// Price-drop email of a price alert (issue 905), like the back-in-stock one next door. The
// notification row stores the alert id only; the product, its price now and the link are read
// when the email is sent (first try or a retry).

export async function priceDropData(
  container: MedusaContainer,
  ref: Partial<PriceAlertRef> | null | undefined,
): Promise<PriceDropData> {
  if (!ref?.price_alert_id) throw new Error("Email has no price_alert_id");
  const [alert] = await container
    .resolve<DemandModuleService>(DEMAND_MODULE)
    .listPriceAlerts({ id: ref.price_alert_id, status: "sending" }, { take: 1 });
  if (!alert) throw new Error(`Price alert ${ref.price_alert_id} is not waiting to be sent`);
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_variant",
    fields: ["title", "product.title", "product.handle", "product.status"],
    filters: { id: alert.variant_id },
  });
  const v = data[0] as
    | { title?: string | null; product?: { title: string; handle: string; status: string } | null }
    | undefined;
  if (!v?.product || v.product.status !== ProductStatus.PUBLISHED) {
    throw new Error(`Price alert ${alert.id}: the product is not published`);
  }
  // The email states the price now. If it went back up before the email left, nothing true
  // can be sent: the send fails and, after the last retry, the alert is `failed`.
  const price = (await currentPrices(container, [alert.product_id])).get(alert.variant_id);
  if (price === undefined || price > alert.target_amount) {
    throw new Error(`Price alert ${alert.id}: the price is no longer at or below the target`);
  }
  const locale = alert.locale === "bn" ? "bn" : "en";
  const store = await storeInfo(container, locale);
  return {
    locale,
    store,
    product: {
      title: [v.product.title, v.title && !NO_VARIANT.has(v.title) ? v.title : null]
        .filter(Boolean)
        .join(" · "),
      price,
      target: alert.target_amount,
      // No /bn link while the Bangla site is off (issue 1435).
      url: `${store.url}${(await linkLocale(container, locale)) === "bn" ? "/bn" : ""}/${v.product.handle}`,
    },
  };
}

/**
 * Ends a `sending` alert: `notified` once the email is out, `failed` after the last retry,
 * `cancelled` when the address stopped alert emails in between (issue 1718).
 */
export async function settlePriceAlert(
  container: MedusaContainer,
  id: string,
  status: "notified" | "failed" | "cancelled",
) {
  const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
  const [alert] = await demand.listPriceAlerts(
    { id, status: "sending" },
    { select: ["variant_id", "email"], take: 1 },
  );
  if (!alert) return;
  // The rows claimed with it (same product and address) share its outcome.
  await demand.updatePriceAlerts({
    selector: { variant_id: alert.variant_id, email: alert.email, status: "sending" },
    data: { status, ...(status === "notified" && { notified_at: new Date() }) },
  });
}
