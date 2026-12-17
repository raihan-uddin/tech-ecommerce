import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../lib/audit/actor";
import {
  AUDIT_EXPORT_BATCH_SIZE,
  AUDIT_EXPORT_MAX_ROWS,
  AuditFilterSchema,
  auditCsvHeaderLine,
  buildAuditFilters,
  formatAuditCsvRow,
  summarizeExportFilters,
  type ExportableAuditEntry,
} from "../../../../lib/audit/export";
import { recordAudit } from "../../../../lib/audit/record";
import { can, staffAccess } from "../../../../lib/rbac/guard";
import { AUDIT_LOG_MODULE } from "../../../../modules/audit-log";
import type AuditLogModuleService from "../../../../modules/audit-log/service";

/**
 * GET /admin/audit/export (`audit.export`, #732): streams the filtered Activity log as CSV
 * (capped at 50,000 rows). Uses the exact same filter builder as GET /admin/audit and writes an
 * `audit.export` entry before streaming (fail-closed) while excluding that entry from the file.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const parsed = AuditFilterSchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ type: "invalid_data", message: z.prettifyError(parsed.error) });
    return;
  }
  const q = parsed.data;
  const baseFilters = buildAuditFilters(q);
  const audit = req.scope.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);

  const [, totalMatching] = await audit.listAndCountAuditEntries(baseFilters, { take: 1 });
  const capped = totalMatching > AUDIT_EXPORT_MAX_ROWS;
  const toExport = Math.min(totalMatching, AUDIT_EXPORT_MAX_ROWS);

  // Record the export before streaming (fail-closed) and exclude this entry from the CSV itself.
  const exportEntry = await recordAudit(req.scope, {
    actor: auditActor(req),
    action: "audit.export",
    entity_type: "audit_log",
    after: {
      filters: summarizeExportFilters(q),
      exported_rows: toExport,
      total_matching: totalMatching,
      capped,
    },
  });

  const exportFilters = { ...baseFilters, id: { $ne: exportEntry.id } };
  const includeCost = can(staffAccess(req), "cost.view");

  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="activity-log.csv"');
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (capped) res.setHeader("X-Audit-Export-Capped", "true");

  res.write(auditCsvHeaderLine());
  try {
    for (let offset = 0; offset < toExport; offset += AUDIT_EXPORT_BATCH_SIZE) {
      const take = Math.min(AUDIT_EXPORT_BATCH_SIZE, toExport - offset);
      const batch = (await audit.listAuditEntries(exportFilters, {
        // `id` breaks ties so pages never repeat or skip rows with the same timestamp.
        order: { created_at: "DESC", id: "DESC" },
        take,
        skip: offset,
      })) as unknown as ExportableAuditEntry[];
      if (batch.length === 0) break;
      for (const entry of batch) {
        res.write(formatAuditCsvRow(entry, { includeCost }));
      }
    }
  } catch (err) {
    // Headers are sent: a truncated file must not look complete. Cut the connection.
    res.destroy(err as Error);
    return;
  }
  res.end();
}
