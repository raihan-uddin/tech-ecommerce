import { Module } from "@medusajs/framework/utils";
import NotFoundLogModuleService from "./service";

export const NOT_FOUND_LOG_MODULE = "notFoundLog";

export default Module(NOT_FOUND_LOG_MODULE, { service: NotFoundLogModuleService });
