import { MedusaService } from "@medusajs/framework/utils";
import { NotFoundHit } from "./models/not-found-hit";

class NotFoundLogModuleService extends MedusaService({ NotFoundHit }) {}

export default NotFoundLogModuleService;
