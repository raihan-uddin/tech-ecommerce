import { MedusaService } from "@medusajs/framework/utils";
import { ProductCheck } from "./models/product-check";

class ProductCheckModuleService extends MedusaService({ ProductCheck }) {}

export default ProductCheckModuleService;
