import type { MedusaContainer } from "@medusajs/framework/types";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";

/**
 * A write through a core Medusa route is audited by `auditCoreWrites` just after the response
 * is sent, so the entry may not be there yet when the request returns. Polls until at least
 * `count` entries match and returns them all; fails after `timeoutMs`.
 */
export async function waitForAuditEntries(
  container: MedusaContainer,
  filters: Record<string, unknown>,
  count = 1,
  timeoutMs = 5000,
) {
  const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
  const end = Date.now() + timeoutMs;
  for (;;) {
    const entries = await audit.listAuditEntries(filters);
    if (entries.length >= count) return entries;
    if (Date.now() >= end) {
      throw new Error(
        `audit log: ${entries.length} of ${count} expected entries for ` +
          `${JSON.stringify(filters)} after ${timeoutMs} ms`,
      );
    }
    await new Promise((r) => setTimeout(r, 100));
  }
}
