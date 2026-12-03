import type { MedusaContainer } from "@medusajs/framework/types";
import { SHOP_SETTINGS_MODULE } from "../../modules/shop-settings";
import type ShopSettingsModuleService from "../../modules/shop-settings/service";
import { defaultSettings, SETTING_KEYS, validateSetting } from "./schemas";

/**
 * Writes the first value of every setting from `clients/<id>/client.json` (#367). Never
 * overwrites: a key that exists (edited in the admin) is left alone. Values are validated first,
 * so an invalid client.json stops the seed before any write.
 */
export async function seedSettings(container: MedusaContainer, client: unknown) {
  const defaults = defaultSettings(client);
  for (const key of SETTING_KEYS) {
    const check = validateSetting(key, defaults[key]);
    if (!check.ok)
      throw new Error(`client.json seed gives an invalid "${key}" setting:\n${check.error}`);
  }
  const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
  const existing = new Set(
    (await settings.listShopSettings({ key: [...SETTING_KEYS] })).map((s) => s.key),
  );
  const missing = SETTING_KEYS.filter((k) => !existing.has(k));
  if (missing.length) {
    await settings.createShopSettings(
      missing.map((key) => ({ key, value: defaults[key], updated_by: null })),
    );
  }
  return { created: missing };
}
