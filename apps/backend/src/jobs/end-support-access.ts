import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { DEVELOPER_ROLE } from "../lib/rbac/matrix";
import { queueAccessSync } from "../lib/staff/cf-access";
import { STAFF_RBAC_MODULE } from "../modules/staff-rbac";
import type StaffRbacModuleService from "../modules/staff-rbac/service";
import { runningSupport } from "../modules/staff-rbac/service";
import { endSupportAccessWorkflow } from "../workflows/staff/support-access";

/**
 * Each minute (issue 291): switches off every Developer account whose support access has run out
 * (or that is on without one), ends its sessions and records the end. The end time itself is
 * checked on every request (`getAccess`), so nothing depends on this job being on time. One
 * account that fails is logged and tried again the next minute.
 */
export default async function endSupportAccessJob(container: MedusaContainer) {
  const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
  const [role] = await rbac.listRoles({ key: DEVELOPER_ROLE }, { relations: ["users"] });
  const ids = role?.users.map((u) => u.user_id) ?? [];
  if (!ids.length) return;
  const rows = await rbac.listStaffSecurities({ user_id: ids }, { take: null });
  const securityOf = new Map(rows.map((s) => [s.user_id, s]));
  let ended = false;
  for (const user_id of ids) {
    const security = securityOf.get(user_id);
    if (security?.disabled || runningSupport(security)) continue;
    try {
      const { result } = await endSupportAccessWorkflow(container).run({
        input: { user_id, by: "time", actor: { user_id: null, role: null } },
      });
      ended ||= result;
    } catch (err) {
      container
        .resolve(ContainerRegistrationKeys.LOGGER)
        .error(`[support access] end for user=${user_id} failed: ${(err as Error).message}`);
    }
  }
  if (ended) queueAccessSync(container);
}

export const config = { name: "end-support-access", schedule: "* * * * *" };
