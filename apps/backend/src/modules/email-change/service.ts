import { MedusaService } from "@medusajs/framework/utils";
import { CustomerEmailConfirmation } from "./models/customer-email-confirmation";
import { EmailChangeToken } from "./models/email-change-token";

class EmailChangeModuleService extends MedusaService({
  EmailChangeToken,
  CustomerEmailConfirmation,
}) {}

export default EmailChangeModuleService;
