import { Module } from "@medusajs/framework/utils";
import StaffRbacModuleService from "./service";

// Not "rbac": Medusa core reserves that key for its Enterprise RBAC module (Modules.RBAC).
export const STAFF_RBAC_MODULE = "staff_rbac";

export default Module(STAFF_RBAC_MODULE, { service: StaffRbacModuleService });
