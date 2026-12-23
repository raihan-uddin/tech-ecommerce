import { MedusaService } from "@medusajs/framework/utils";
import { ExpectedRestock } from "./models/expected-restock";

class ExpectedRestockModuleService extends MedusaService({ ExpectedRestock }) {}

export default ExpectedRestockModuleService;
