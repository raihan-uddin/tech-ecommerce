import type { MedusaContainer } from "@medusajs/framework/types";
import { MedusaError } from "@medusajs/framework/utils";

export type DemandSettings = { notify_me: boolean; product_requests: boolean };

/** `shop_settings` `demand` (#323): both forms are on until the shop turns one off in admin. */
export async function demandSettings(container: MedusaContainer): Promise<DemandSettings> {
  const value = (await container
    .resolve<{ getSetting(key: string): Promise<unknown> }>("shop_settings")
    .getSetting("demand")) as Partial<DemandSettings> | null;
  return {
    notify_me: value?.notify_me !== false,
    product_requests: value?.product_requests !== false,
  };
}

/** Refuses (400) a store demand form whose toggle is off. */
export async function assertDemandOn(container: MedusaContainer, key: keyof DemandSettings) {
  if ((await demandSettings(container))[key]) return;
  throw new MedusaError(
    MedusaError.Types.NOT_ALLOWED,
    key === "notify_me"
      ? "Stock alerts are turned off for this shop"
      : "Product requests are turned off for this shop",
  );
}
