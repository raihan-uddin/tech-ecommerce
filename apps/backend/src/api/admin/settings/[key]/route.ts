import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { auditActor } from "../../../../lib/audit/actor";
import { revalidateStorefront } from "../../../../lib/settings/revalidate";
import { isSettingKey, validateSetting } from "../../../../lib/settings/schemas";
import { refreshStockStates } from "../../../../lib/stock-refresh";
import { SHOP_SETTINGS_MODULE } from "../../../../modules/shop-settings";
import type ShopSettingsModuleService from "../../../../modules/shop-settings/service";
import { updateShopSettingWorkflow } from "../../../../workflows/settings/update-shop-setting";

/** Keys whose change the storefront shows (header, footer, checkout): revalidate `settings`. */
const STOREFRONT_KEYS = new Set(["business", "stock", "demand", "checkout", "tax"]);

function settingKey(req: MedusaRequest): string {
  const key = req.params.key!;
  if (!isSettingKey(key)) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, `Unknown setting: ${key}`);
  }
  return key;
}

/** GET /admin/settings/:key → {key, value} (`settings.view`; business also `content.publish`). */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const key = settingKey(req);
  const value = await req.scope
    .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
    .getSetting(key);
  res.json({ key, value });
}

/**
 * POST /admin/settings/:key {value} (#367, #627): the whole value, validated by the key's schema
 * (400 with readable errors), saved and audited in one workflow. `tax` is Owner only and keeps
 * Medusa's VAT rate in sync; `business` highlights may also be changed by Content & SEO.
 */
export async function POST(req: MedusaRequest<{ value?: unknown }>, res: MedusaResponse) {
  const key = settingKey(req);
  const check = validateSetting(key, req.body?.value);
  if (!check.ok) {
    res.status(400).json({ type: "invalid_data", message: check.error });
    return;
  }
  const { result } = await updateShopSettingWorkflow(req.scope).run({
    input: { key, value: check.value, actor: auditActor(req) },
  });
  if (STOREFRONT_KEYS.has(key)) {
    void revalidateStorefront(["settings"], req.scope.resolve(ContainerRegistrationKeys.LOGGER));
  }
  // A new low-stock threshold changes product states: search index and product pages follow.
  if (key === "stock" && result.previous?.in_stock_min !== result.value.in_stock_min) {
    void refreshStockStates(req.scope);
  }
  res.json({ key, value: result.value });
}
