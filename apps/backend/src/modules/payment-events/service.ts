import { MedusaService } from "@medusajs/framework/utils";
import { PaymentEvent } from "./models/payment-event";

class PaymentEventsModuleService extends MedusaService({ PaymentEvent }) {}

export default PaymentEventsModuleService;
