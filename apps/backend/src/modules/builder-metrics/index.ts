import { Module } from "@medusajs/framework/utils";
import BuilderMetricsModuleService from "./service";

export const BUILDER_METRICS_MODULE = "builderMetrics";

export default Module(BUILDER_METRICS_MODULE, { service: BuilderMetricsModuleService });
