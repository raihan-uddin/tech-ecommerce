import { MedusaService } from "@medusajs/framework/utils";
import { EmailChangeToken } from "./models/email-change-token";

class EmailChangeModuleService extends MedusaService({ EmailChangeToken }) {}

export default EmailChangeModuleService;
