import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { SHOP_SETTINGS_MODULE } from "../modules/shop-settings";
import { themeFlagValue, type DefaultOnFlag } from "./settings/schemas";

/**
 * Whether the published theme leaves a default-on switch on (`DEFAULT_ON_FLAGS` in
 * @technova/clients: store pickup, wishlist, compare, …): its saved value, else on (a theme saved
 * before the switch existed keeps the feature it had).
 */
export async function themeFlagOn(container: MedusaContainer, flag: DefaultOnFlag) {
  const theme = (await container
    .resolve<{ getSetting(key: string): Promise<unknown> }>(SHOP_SETTINGS_MODULE)
    .getSetting("theme")) as { flags?: unknown } | null;
  return themeFlagValue(theme?.flags, flag);
}

/**
 * Middleware: 404 for a shopper route of a feature the shop switched off. The data is kept, so
 * switching it on again brings everything back.
 */
export function requireThemeFlag(flag: DefaultOnFlag) {
  return async (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
    if (await themeFlagOn(req.scope, flag)) return next();
    res.status(404).json({ type: "not_found", message: "This feature is not available." });
  };
}
