import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditEntryFor, AuditQuerySchema, buildAuditFilters } from "../../../lib/audit/export";
import { staffAccess } from "../../../lib/rbac/guard";
import { AUDIT_LOG_MODULE } from "../../../modules/audit-log";
import type AuditLogModuleService from "../../../modules/audit-log/service";

export const AuditQuery = AuditQuerySchema;

/**
 * GET /admin/audit (`audit.view`, #294): newest first, with filters. Read-only: the audit log
 * has no update or delete route. Cost fields inside entries are stripped for roles without
 * `cost.view` by the admin response filter; the reason for a support access is only for
 * `staff.manage` (issue 291).
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const parsed = AuditQuery.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ type: "invalid_data", message: z.prettifyError(parsed.error) });
    return;
  }
  const q = parsed.data;
  const filters = buildAuditFilters(q);
  const [entries, count] = await req.scope
    .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
    .listAndCountAuditEntries(filters, {
      order: { created_at: "DESC" },
      take: q.limit,
      skip: q.offset,
    });
  const access = staffAccess(req);
  res.json({
    entries: entries.map((e) => auditEntryFor(access, e)),
    count,
    limit: q.limit,
    offset: q.offset,
  });
}
