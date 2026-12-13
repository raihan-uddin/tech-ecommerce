import { ModuleProvider, Modules } from "@medusajs/framework/utils";
import GoogleAuthService from "./service";

export default ModuleProvider(Modules.AUTH, {
  services: [GoogleAuthService],
});
