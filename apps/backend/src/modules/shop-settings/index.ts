import { Module } from "@medusajs/framework/utils";
import ShopSettingsModuleService from "./service";

// Not "settings": Medusa 2.23 core ships @medusajs/settings under that key.
export const SHOP_SETTINGS_MODULE = "shop_settings";

export default Module(SHOP_SETTINGS_MODULE, { service: ShopSettingsModuleService });
