import { Module } from "@medusajs/framework/utils";
import ReorderPointModuleService from "./service";

export const REORDER_POINT_MODULE = "reorder_point";

export default Module(REORDER_POINT_MODULE, { service: ReorderPointModuleService });
