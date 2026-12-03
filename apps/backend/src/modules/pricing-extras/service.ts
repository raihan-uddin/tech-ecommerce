import { MedusaService } from "@medusajs/framework/utils";
import { VariantCost, VariantPriceInfo } from "./models/pricing-extras";

class PricingExtrasModuleService extends MedusaService({ VariantCost, VariantPriceInfo }) {}

export default PricingExtrasModuleService;
