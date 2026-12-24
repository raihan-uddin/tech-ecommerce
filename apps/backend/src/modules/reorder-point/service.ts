import { MedusaService } from "@medusajs/framework/utils";
import { ReorderPoint } from "./models/reorder-point";

class ReorderPointModuleService extends MedusaService({ ReorderPoint }) {}

export default ReorderPointModuleService;
