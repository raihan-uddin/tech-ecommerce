import { ModuleProvider, Modules } from "@medusajs/framework/utils";
import BkashPaymentProvider from "./service";

export default ModuleProvider(Modules.PAYMENT, {
  services: [BkashPaymentProvider],
});
