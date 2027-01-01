import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { Modules } from "@medusajs/framework/utils";
import { queueEmail } from "../lib/email/order-emails";
import { STAFF_OWNER_ENDED } from "../lib/email/templates";
import { OWNER_ROLE } from "../lib/rbac/matrix";
import { recordAuditWithRetry } from "../lib/audit/record";
import { STAFF_RBAC_MODULE } from "../modules/staff-rbac";
import type StaffRbacModuleService from "../modules/staff-rbac/service";
import { storedSupport } from "../modules/staff-rbac/service";

/**
 * A deleted staff user loses their role and is switched off (security review H1). The guard
 * also refuses any token whose user no longer exists, so access ends even before this runs.
 */
export default async function staffUserDeleted({
  event: { data },
  container,
}: SubscriberArgs<{ id: string }>) {
  const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
  const [security] = await rbac.listStaffSecurities({ user_id: data.id });
  const support = storedSupport(security);
  const wasOwner = (await rbac.getAccess(data.id)).role === OWNER_ROLE && !security?.disabled;
  // First: it also clears a support access (issue 291) with its reason.
  await rbac.setUserDisabled(data.id, true);
  if (support) {
    await recordAuditWithRetry(container, {
      actor: { user_id: null, role: null },
      action: "breakglass.end",
      entity_type: "user",
      entity_id: data.id,
      before: { ends_at: support.ends_at.toISOString() },
      after: { ended: "account_deleted" },
      source: "system",
    });
  }
  const rows = await rbac.listUserRoles({ user_id: data.id });
  if (rows.length) await rbac.deleteUserRoles(rows.map((r) => r.id));
  if (!wasOwner) return;
  const [user] = await container
    .resolve(Modules.USER)
    .listUsers({ id: data.id }, { select: ["id", "email"], withDeleted: true });
  if (!user) return;
  await queueEmail(container, {
    to: user.email,
    template: STAFF_OWNER_ENDED,
    ref: { user_id: data.id, how: "off" },
    idempotency_key: `${STAFF_OWNER_ENDED}:${data.id}:deleted`,
    trigger: "user.deleted",
  });
}

export const config: SubscriberConfig = { event: "user.deleted" };
