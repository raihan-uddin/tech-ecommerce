import { MedusaService } from "@medusajs/framework/utils";
import { AuditEntry } from "./models/audit-entry";

/**
 * Audit log (#294). Callers write through `record()` (lib/audit/record.ts), which masks secrets.
 * There is no HTTP route that updates or deletes entries, and the database refuses it.
 */
class AuditLogModuleService extends MedusaService({ AuditEntry }) {}

export default AuditLogModuleService;
