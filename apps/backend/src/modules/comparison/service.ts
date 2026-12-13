import { MedusaService } from "@medusajs/framework/utils";
import { Comparison } from "./models/comparison";

class ComparisonModuleService extends MedusaService({ Comparison }) {}

export default ComparisonModuleService;
