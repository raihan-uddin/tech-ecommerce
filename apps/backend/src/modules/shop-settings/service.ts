import { MedusaService } from "@medusajs/framework/utils";
import { sendWaitingChanges } from "../../lib/storefront-revalidate";
import { OrderNumberCounter } from "./models/order-number-counter";
import { ShopSetting } from "./models/shop-setting";

class ShopSettingsModuleService extends MedusaService({ OrderNumberCounter, ShopSetting }) {
  /** Medusa calls this when the process stops, after the event worker and before the database. */
  __hooks = { onApplicationShutdown: sendWaitingChanges };

  /** The stored value of `key`, or null when it was never set. */
  async getSetting<T = Record<string, unknown>>(key: string): Promise<T | null> {
    const [row] = await this.listShopSettings({ key }, { take: 1 });
    return (row?.value as T | undefined) ?? null;
  }
}

export default ShopSettingsModuleService;
