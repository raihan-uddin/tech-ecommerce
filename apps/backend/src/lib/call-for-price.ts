import type { MedusaContainer } from "@medusajs/framework/types";
import { MedusaError } from "@medusajs/framework/utils";
import { PRICING_EXTRAS_MODULE } from "../modules/pricing-extras";
import type PricingExtrasModuleService from "../modules/pricing-extras/service";

export const CALL_FOR_PRICE_MESSAGE = "This item is call for price";

/**
 * Refuses (400) when any of these variants is call for price (#719). Enforced on the server in
 * the cart workflows, because a call-for-price variant may still carry an old cash price.
 */
export async function assertNotCallForPrice(
  container: MedusaContainer,
  variantIds: (string | null | undefined)[],
) {
  const ids = [...new Set(variantIds.filter((id): id is string => !!id))];
  if (!ids.length) return;
  const flagged = await container
    .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
    .listVariantPriceInfos({ variant_id: ids, call_for_price: true }, { select: ["id"], take: 1 });
  if (flagged.length) throw new MedusaError(MedusaError.Types.INVALID_DATA, CALL_FOR_PRICE_MESSAGE);
}
