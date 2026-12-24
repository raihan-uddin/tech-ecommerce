import { MedusaService } from "@medusajs/framework/utils";
import { ReturnNotice } from "./models/return-notice";

class ReturnNoticeModuleService extends MedusaService({ ReturnNotice }) {}

export default ReturnNoticeModuleService;
