import { Module } from "@medusajs/framework/utils";
import ExpectedRestockModuleService from "./service";

export const EXPECTED_RESTOCK_MODULE = "expected_restock";

export default Module(EXPECTED_RESTOCK_MODULE, { service: ExpectedRestockModuleService });
