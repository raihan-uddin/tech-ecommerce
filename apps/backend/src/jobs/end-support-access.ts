import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { DEVELOPER_ROLE } from "../lib/rbac/matrix";
import { queueAccessSync } from "../lib/staff/cf-access";
import { staffClock } from "../lib/staff/login-settings";
import { STAFF_RBAC_MODULE } from "../modules/staff-rbac";
import type StaffRbacModuleService from "../modules/staff-rbac/service";
import { endSupportAccessWorkflow } from "../workflows/staff/support-access";

/**
 * Each minute (issue 291): ends every support access that has run out, switches off a Developer
 * account that is on without one, ends their sessions and records the end. The end time itself is
 * checked on every request (`getAccess`), so nothing depends on this job being on time. One
 * account that fails is logged and tried again the next minute.
 */
export default async function endSupportAccessJob(container: MedusaContainer) {
  const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
  const [role] = await rbac.listRoles({ key: DEVELOPER_ROLE }, { relations: ["users"] });
  const developers = role?.users.map((u) => u.user_id) ?? [];
  const [rows, over] = await Promise.all([
    rbac.listStaffSecurities({ user_id: developers }, { take: null }),
    // Run out, whatever the role: an account whose deletion stopped halfway has none.
    rbac.listStaffSecurities(
      { support_ends_at: { $lte: new Date(staffClock.now()) } },
      { take: null },
    ),
  ]);
  const off = new Set(rows.filter((s) => s.disabled).map((s) => s.user_id));
  const switchedOn = developers.filter((id) => !off.has(id));
  let ended = false;
  for (const user_id of new Set([...over.map((s) => s.user_id), ...switchedOn])) {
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
