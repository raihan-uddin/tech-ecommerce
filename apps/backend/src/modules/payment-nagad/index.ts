import { ModuleProvider, Modules } from "@medusajs/framework/utils";
import NagadPaymentProvider from "./service";

export default ModuleProvider(Modules.PAYMENT, {
  services: [NagadPaymentProvider],
});
