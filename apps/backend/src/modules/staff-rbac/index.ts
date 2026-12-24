import { Module } from "@medusajs/framework/utils";
import { STAFF_RBAC_MODULE } from "./key";
import StaffRbacModuleService from "./service";

export { STAFF_RBAC_MODULE };

export default Module(STAFF_RBAC_MODULE, { service: StaffRbacModuleService });
