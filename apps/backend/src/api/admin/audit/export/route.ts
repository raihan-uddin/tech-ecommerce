import { once } from "node:events";
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../lib/audit/actor";
import {
  AUDIT_EXPORT_BATCH_SIZE,
  AUDIT_EXPORT_MAX_ROWS,
  atSnapshot,
  auditEntryFor,
  AuditFilterSchema,
  auditCsvHeaderLine,
  formatAuditCsvRow,
  summarizeExportFilters,
  visibleEntries,
  type ExportableAuditEntry,
} from "../../../../lib/audit/export";
import { auditFilters } from "../../../../lib/audit/product-entries";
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
  // The log keeps growing while we page through it: only rows that exist now are exported.
  const snapshot = new Date();
  const access = staffAccess(req);
  const baseFilters = visibleEntries(
    access,
    atSnapshot(await auditFilters(req.scope, q), snapshot),
  );
  const audit = req.scope.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);

  const [, totalMatching] = await audit.listAndCountAuditEntries(baseFilters, { take: 1 });
  const capped = totalMatching > AUDIT_EXPORT_MAX_ROWS;
  const toExport = Math.min(totalMatching, AUDIT_EXPORT_MAX_ROWS);

  // Record the export before streaming (fail-closed).
  await recordAudit(req.scope, {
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

  // The export's own entry is newer than the snapshot, so it is not in the file.
  const exportFilters = baseFilters;
  const includeCost = can(access, "cost.view");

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
        // Backpressure: wait for the socket to drain (or the client to leave).
        if (!res.write(formatAuditCsvRow(auditEntryFor(access, entry), { includeCost }))) {
          await Promise.race([once(res, "drain"), once(res, "close")]);
          if (res.destroyed || res.writableEnded) return;
        }
      }
    }
  } catch (err) {
    // Headers are sent: a truncated file must not look complete. Cut the connection.
    res.destroy(err as Error);
    return;
  }
  res.end();
}
