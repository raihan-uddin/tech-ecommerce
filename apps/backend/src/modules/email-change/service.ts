import { MedusaService } from "@medusajs/framework/utils";
import { CustomerEmailConfirmation } from "./models/customer-email-confirmation";
import { EmailChangeToken } from "./models/email-change-token";
import { EmailOptOut } from "./models/email-opt-out";

class EmailChangeModuleService extends MedusaService({
  EmailChangeToken,
  CustomerEmailConfirmation,
  EmailOptOut,
}) {}

export default EmailChangeModuleService;
