import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { AUDIT_LOG_MODULE } from "../../../modules/audit-log";
import type AuditLogModuleService from "../../../modules/audit-log/service";

export const AuditQuery = z
  .object({
    actor_user_id: z.string().optional(),
    action: z.string().optional(), // exact, or a prefix ending in "." (e.g. "price.")
    entity_type: z.string().optional(),
    entity_id: z.string().optional(),
    source: z.enum(["medusa", "payload", "system"]).optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict();

/**
 * GET /admin/audit (`audit.view`, #294): newest first, with filters. Read-only: the audit log
 * has no update or delete route. Cost fields inside entries are stripped for roles without
 * `cost.view` by the admin response filter.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const parsed = AuditQuery.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ type: "invalid_data", message: z.prettifyError(parsed.error) });
    return;
  }
  const q = parsed.data;
  const filters: Record<string, unknown> = {};
  for (const k of ["actor_user_id", "entity_type", "entity_id", "source"] as const) {
    if (q[k]) filters[k] = q[k];
  }
  if (q.action) filters.action = q.action.endsWith(".") ? { $like: `${q.action}%` } : q.action;
  if (q.from || q.to) {
    filters.created_at = { ...(q.from && { $gte: q.from }), ...(q.to && { $lte: q.to }) };
  }
  const [entries, count] = await req.scope
    .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
    .listAndCountAuditEntries(filters, {
      order: { created_at: "DESC" },
      take: q.limit,
      skip: q.offset,
    });
  res.json({ entries, count, limit: q.limit, offset: q.offset });
}
