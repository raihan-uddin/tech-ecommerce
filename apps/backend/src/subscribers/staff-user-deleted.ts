import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { STAFF_RBAC_MODULE } from "../modules/staff-rbac";
import type StaffRbacModuleService from "../modules/staff-rbac/service";

/**
 * A deleted staff user loses their role and is switched off (security review H1). The guard
 * also refuses any token whose user no longer exists, so access ends even before this runs.
 */
export default async function staffUserDeleted({
  event: { data },
  container,
}: SubscriberArgs<{ id: string }>) {
  const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
  const rows = await rbac.listUserRoles({ user_id: data.id });
  if (rows.length) await rbac.deleteUserRoles(rows.map((r) => r.id));
  await rbac.setUserDisabled(data.id, true);
}

export const config: SubscriberConfig = { event: "user.deleted" };
