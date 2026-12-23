import { MedusaService } from "@medusajs/framework/utils";
import { BuilderMetric } from "./models/builder-metric";

class BuilderMetricsModuleService extends MedusaService({ BuilderMetric }) {}

export default BuilderMetricsModuleService;
