import { Module } from "@medusajs/framework/utils";
import BuilderAccountModuleService from "./service";

export const BUILDER_ACCOUNT_MODULE = "builder_account";

export default Module(BUILDER_ACCOUNT_MODULE, { service: BuilderAccountModuleService });
