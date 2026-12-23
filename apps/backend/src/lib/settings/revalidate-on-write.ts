import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { revalidateStorefront } from "./revalidate";

/**
 * Delivery fees are edited on Medusa's own shipping-option screen, and the storefront reads them
 * from `GET /store/settings/storefront` under its `settings` cache tag: the product page's delivery
 * card and the home banner copy that names the fees (issue 1544). After a successful write to a
 * shipping option this drops that cache, so a new fee shows at once and not after the safety
 * lifetime. Best effort, like every revalidation.
 */
export function revalidateSettingsAfterWrite(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  res.on("finish", () => {
    if (res.statusCode >= 400) return;
    void revalidateStorefront(["settings"], req.scope.resolve(ContainerRegistrationKeys.LOGGER));
  });
  next();
}
