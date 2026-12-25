import { Module } from "@medusajs/framework/utils";
import ReturnNoticeModuleService from "./service";

export const RETURN_NOTICE_MODULE = "return_notice";

export default Module(RETURN_NOTICE_MODULE, { service: ReturnNoticeModuleService });
