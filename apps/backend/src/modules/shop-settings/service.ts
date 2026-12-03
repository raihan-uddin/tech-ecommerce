import { MedusaService } from "@medusajs/framework/utils";
import { ShopSetting } from "./models/shop-setting";

class ShopSettingsModuleService extends MedusaService({ ShopSetting }) {
  /** The stored value of `key`, or null when it was never set. */
  async getSetting<T = Record<string, unknown>>(key: string): Promise<T | null> {
    const [row] = await this.listShopSettings({ key }, { take: 1 });
    return (row?.value as T | undefined) ?? null;
  }
}

export default ShopSettingsModuleService;
