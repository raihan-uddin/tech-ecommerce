import { ModuleProvider, Modules } from "@medusajs/framework/utils";
import ShowroomPaymentProvider from "./service";

export default ModuleProvider(Modules.PAYMENT, {
  services: [ShowroomPaymentProvider],
});
