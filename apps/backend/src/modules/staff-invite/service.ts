import { MedusaService } from "@medusajs/framework/utils";
import { StaffInviteRole } from "./models/staff-invite-role";

class StaffInviteModuleService extends MedusaService({ StaffInviteRole }) {}

export default StaffInviteModuleService;
