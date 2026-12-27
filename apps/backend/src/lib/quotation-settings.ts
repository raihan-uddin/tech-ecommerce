import type { MedusaContainer } from "@medusajs/framework/types";
import { SHOP_SETTINGS_MODULE } from "../modules/shop-settings";
import type ShopSettingsModuleService from "../modules/shop-settings/service";

/** Shop settings → Quotations: days a share link lives after its quotation expires; null = off. */
export async function linkDays(scope: MedusaContainer): Promise<number | null> {
  const saved = await scope
    .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
    .getSetting<{ link_days?: number | null }>("quotations");
  return saved?.link_days ?? null;
}
