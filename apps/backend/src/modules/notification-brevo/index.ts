import { ModuleProvider, Modules } from "@medusajs/framework/utils";
import BrevoNotificationProvider from "./service";

export default ModuleProvider(Modules.NOTIFICATION, {
  services: [BrevoNotificationProvider],
});
