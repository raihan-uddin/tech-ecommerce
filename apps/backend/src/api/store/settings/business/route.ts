import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { SHOP_SETTINGS_MODULE } from "../../../../modules/shop-settings";
import type ShopSettingsModuleService from "../../../../modules/shop-settings/service";

/**
 * GET /store/settings/business → {business} (#367): the whole `business` setting, which is
 * public by design (footer, contact page, schema, invoices show it; lead decision 3 Dec 2026).
 * Never put secrets in this key. Storefront cache tag: `settings`.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const business = await req.scope
    .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
    .getSetting("business");
  if (!business) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Business settings not set");
  res.json({ business });
}
