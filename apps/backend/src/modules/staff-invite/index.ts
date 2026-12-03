import { Module } from "@medusajs/framework/utils";
import StaffInviteModuleService from "./service";

export const STAFF_INVITE_MODULE = "staffInvite";

export default Module(STAFF_INVITE_MODULE, { service: StaffInviteModuleService });
