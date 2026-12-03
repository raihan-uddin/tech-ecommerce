import { Module } from "@medusajs/framework/utils";
import PricingExtrasModuleService from "./service";

export const PRICING_EXTRAS_MODULE = "pricingExtras";

export default Module(PRICING_EXTRAS_MODULE, { service: PricingExtrasModuleService });
