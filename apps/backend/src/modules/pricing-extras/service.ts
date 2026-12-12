import { MedusaService } from "@medusajs/framework/utils";
import { VariantCost, VariantPriceInfo, VariantPricePoint } from "./models/pricing-extras";

class PricingExtrasModuleService extends MedusaService({
  VariantCost,
  VariantPriceInfo,
  VariantPricePoint,
}) {}

export default PricingExtrasModuleService;
