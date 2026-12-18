import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { readVersions, THEME_VERSIONS_KEY } from "../../../../lib/theme-history";
import { SHOP_SETTINGS_MODULE } from "../../../../modules/shop-settings";
import type ShopSettingsModuleService from "../../../../modules/shop-settings/service";

/**
 * GET /admin/theme/versions (`theme.view`, issue 354) → {versions}: published themes, newest
 * first, last 20 kept. The screen marks the one equal to the live theme.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const raw = await req.scope
    .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
    .getSetting(THEME_VERSIONS_KEY);
  res.json({ versions: readVersions(raw).items });
}
