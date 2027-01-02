import { z } from "@medusajs/framework/zod";
import type { StaffAccess } from "../../modules/staff-rbac/service";
import { can, stripCost } from "../rbac/guard";
import { maskSecrets, SUPPORT_ACCESS_ACTIONS } from "./record";

/** Maximum rows included in a single CSV export (#732). */
export const AUDIT_EXPORT_MAX_ROWS = 50_000;
export const AUDIT_EXPORT_BATCH_SIZE = 1_000;

export const AuditFilterSchema = z
  .object({
    actor_user_id: z.string().optional(),
    action: z.string().optional(), // exact, a prefix ("price.") or an ending (".export")
    entity_type: z.string().optional(),
    entity_id: z.string().optional(),
    /** Matches `entity_id === prefix` or `entity_id LIKE '<prefix>:%'` (e.g. inventory levels). */
    entity_id_prefix: z.string().optional(),
    source: z.enum(["medusa", "payload", "system"]).optional(),
    /** Support access only (`true`) or everything else (`false`), issue 291. */
    breakglass: z.enum(["true", "false"]).optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    /** A product's own entries and those of its variants and stock items (issue 2437). */
    product_id: z.string().min(1).max(100).optional(),
  })
  .strict();

export const AuditQuerySchema = AuditFilterSchema.extend({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
}).strict();

export type AuditFilterInput = z.infer<typeof AuditFilterSchema>;

/** Escapes `\`, `%` and `_` so a typed prefix matches literally in a LIKE pattern. */
export const likeEscape = (v: string): string => v.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Builds the database filter object shared by GET /admin/audit and GET /admin/audit/export, all but
 * `product_id`, which needs the database: both use `auditFilters` (product-entries.ts).
 */
export function buildAuditFilters(q: AuditFilterInput): Record<string, unknown> {
  const filters: Record<string, unknown> = {};
  for (const k of ["actor_user_id", "entity_type", "entity_id", "source"] as const) {
    if (q[k]) filters[k] = q[k];
  }
  if (q.breakglass) filters.breakglass = q.breakglass === "true";
  if (q.entity_id_prefix && !q.entity_id) {
    filters.$or = [
      { entity_id: q.entity_id_prefix },
      { entity_id: { $like: `${likeEscape(q.entity_id_prefix)}:%` } },
    ];
  }
  if (q.action) {
    const text = likeEscape(q.action);
    filters.action = q.action.endsWith(".")
      ? { $like: `${text}%` }
      : q.action.startsWith(".")
        ? { $like: `%${text}` }
        : q.action;
  }
  if (q.from || q.to) {
    filters.created_at = { ...(q.from && { $gte: q.from }), ...(q.to && { $lte: q.to }) };
  }
  return filters;
}

/**
 * Bounds a filter to the rows that existed at `at`, so an export that pages through a log that
 * keeps growing neither repeats nor drops rows, and its row count is exact. Rows written later
 * (including the export's own entry) fall outside; an upper date the filter already has wins
 * when it is earlier.
 */
export function atSnapshot(filters: Record<string, unknown>, at: Date): Record<string, unknown> {
  const range = (filters.created_at ?? {}) as { $gte?: Date; $lte?: Date };
  const upper = range.$lte && range.$lte < at ? range.$lte : at;
  return { ...filters, created_at: { ...range, $lte: upper } };
}

/**
 * The entries this reader may see: cost changes are left out whole without `cost.view`. The
 * response filter would only empty them, and that a cost changed, and when, would still show.
 */
export function visibleEntries(
  access: StaffAccess,
  filters: Record<string, unknown>,
): Record<string, unknown> {
  if (can(access, "cost.view")) return filters;
  const more = (filters.$and ?? []) as unknown[];
  return { ...filters, $and: [...more, { $not: { action: { $like: "cost.%" } } }] };
}

/** The right needed to read `after.reason` of an entry, or null when everyone may. */
function reasonRight(action: string): string | null {
  // A support access (issue 291): not for the support person and other readers.
  if (action.startsWith(SUPPORT_ACCESS_ACTIONS)) return "staff.manage";
  // The Owner's reason to sell below the minimum margin: it can name the cost.
  if (action.startsWith("price_list.campaign.") || action === "promotions.activate") {
    return "cost.view";
  }
  return null;
}

/** An entry as this reader may see it: without a reason that needs a right they do not have. */
export function auditEntryFor<T extends { action: string; after?: unknown }>(
  access: StaffAccess,
  entry: T,
): T {
  const right = reasonRight(entry.action);
  if (!right || can(access, right)) return entry;
  const after = { ...(entry.after as Record<string, unknown> | null) };
  delete after.reason;
  return { ...entry, after };
}

/** Compact summary of the active query filters for the `audit.export` audit entry. */
export function summarizeExportFilters(q: AuditFilterInput): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of [
    "actor_user_id",
    "action",
    "entity_type",
    "entity_id",
    "entity_id_prefix",
    "source",
    "breakglass",
    "product_id",
  ] as const) {
    if (q[k]) out[k] = q[k];
  }
  if (q.from) out.from = q.from.toISOString();
  if (q.to) out.to = q.to.toISOString();
  return out;
}

/** Characters that spreadsheet apps treat as formula starters. */
const FORMULA = /^[=+\-@\t\r]/;

/** Escapes a single CSV cell per RFC 4180 and neutralises spreadsheet formulas. */
export function csvCell(value: string | number | boolean | null | undefined): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const safe = FORMULA.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

const dhakaTime = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Dhaka",
  dateStyle: "short",
  timeStyle: "medium",
});

export const AUDIT_CSV_HEADER = [
  "When",
  "Actor",
  "Role",
  "Action",
  "Support access",
  "Record type",
  "Record ID",
  "Source",
  "Before",
  "After",
] as const;

export type ExportableAuditEntry = {
  created_at: string | Date;
  actor_email?: string | null;
  actor_user_id?: string | null;
  actor_role?: string | null;
  action: string;
  breakglass?: boolean;
  entity_type: string;
  entity_id?: string | null;
  source: string;
  before?: unknown;
  after?: unknown;
};

/** UTF-8 BOM + CSV header row so Excel reads Bangla cleanly. */
export function auditCsvHeaderLine(): string {
  return "\uFEFF" + AUDIT_CSV_HEADER.join(",") + "\r\n";
}

function safeJsonCell(value: unknown, includeCost: boolean): string {
  if (value === null || value === undefined) return "";
  const sanitized = maskSecrets(includeCost ? value : stripCost(value));
  return JSON.stringify(sanitized);
}

/** Formats one audit entry as a single RFC 4180 CSV line (excluding IP/user-agent/secrets). */
export function formatAuditCsvRow(
  entry: ExportableAuditEntry,
  opts: { includeCost: boolean },
): string {
  const when = dhakaTime.format(new Date(entry.created_at));
  const actor = entry.actor_email ?? entry.actor_user_id ?? "System";
  return (
    [
      when,
      actor,
      entry.actor_role ?? "",
      entry.action,
      entry.breakglass ? "yes" : "no",
      entry.entity_type,
      entry.entity_id ?? "",
      entry.source,
      safeJsonCell(entry.before, opts.includeCost),
      safeJsonCell(entry.after, opts.includeCost),
    ]
      .map(csvCell)
      .join(",") + "\r\n"
  );
}
