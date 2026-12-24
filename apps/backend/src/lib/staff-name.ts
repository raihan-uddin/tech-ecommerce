import type { MedusaContainer } from "@medusajs/framework/types";
import { SHOP_SETTINGS_MODULE } from "../modules/shop-settings";
import type ShopSettingsModuleService from "../modules/shop-settings/service";
import { sellerOf, type BusinessSetting } from "./invoice/data";

/**
 * The public name rule for staff (issue 1736), shared with the storefront and the admin in
 * `@technova/clients/staff-name` (TypeScript ESM, required by a non-literal specifier like
 * lib/stock-count.ts). Null = show the shop's name.
 */
type StaffNamePackage = { publicStaffName(name: unknown): string | null };
const specifier: string = "@technova/clients/staff-name";
// eslint-disable-next-line @typescript-eslint/no-require-imports
export const { publicStaffName } = require(specifier) as StaffNamePackage;

/** The shop's name from Settings, as customers read it in each language. */
export async function shopNames(container: MedusaContainer): Promise<{ en: string; bn: string }> {
  const business = await container
    .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
    .getSetting<BusinessSetting>("business");
  return { en: sellerOf(business, "en").name, bn: sellerOf(business, "bn").name };
}
