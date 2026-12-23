import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { normalizeBdMobile } from "../../../../lib/bd-mobile";
import { DEMAND_MODULE } from "../../../../modules/demand";
import { LEAD_KINDS, TICKET_STATUSES } from "../../../../modules/demand/models/demand";
import type DemandModuleService from "../../../../modules/demand/service";
import { likePattern, listParams, seesContacts } from "../helpers";

/**
 * Fields of a builder lead (issue 610). Name, phone, area and the customer's note can identify
 * the person, so they are omitted without `customers.view`. The package is the server-priced
 * snapshot (no cost prices), shown to every role on the Demand board.
 */
const LEAD_FIELDS = [
  "id",
  "lead_number",
  "kind",
  "name",
  "phone",
  "area",
  "preferred_date",
  "note",
  "package",
  "locale",
  "status",
  "staff_note",
  "created_at",
] as const;

const PRIVATE = new Set(["name", "phone", "area", "note"]);

/** One lead as this staff member may see it. */
export function presentLead(row: Record<string, unknown>, contacts: boolean) {
  const out: Record<string, unknown> = {};
  for (const field of LEAD_FIELDS) {
    if (!contacts && PRIVATE.has(field)) continue;
    out[field] = row[field] ?? null;
  }
  return out;
}

const kindParam = z.enum(LEAD_KINDS).optional();

/**
 * GET /admin/demand/leads?status&kind&q&limit&offset (`demand.view`, issue 610). Newest first.
 * Without `customers.view`, `q` matches the request number only.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { status, q, limit, offset } = listParams(req.query, TICKET_STATUSES);
  const kind = kindParam.safeParse((req.query as Record<string, unknown>).kind);
  if (!kind.success) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "kind: site_survey or engineer");
  }
  const contacts = seesContacts(req);
  const filters: Record<string, unknown> = {
    ...(status ? { status } : {}),
    ...(kind.data ? { kind: kind.data } : {}),
  };
  if (q) {
    const like = likePattern(q);
    const phone = normalizeBdMobile(q);
    filters.$or = contacts
      ? [
          { lead_number: { $ilike: like } },
          { name: { $ilike: like } },
          { phone: { $ilike: likePattern(phone ?? q) } },
          { area: { $ilike: like } },
        ]
      : [{ lead_number: { $ilike: like } }];
  }
  const [leads, count] = await req.scope
    .resolve<DemandModuleService>(DEMAND_MODULE)
    .listAndCountBuilderLeads(filters, {
      select: [...LEAD_FIELDS],
      order: { created_at: "DESC" },
      take: limit,
      skip: offset,
    });
  res.json({
    leads: leads.map((row) => presentLead(row as Record<string, unknown>, contacts)),
    count,
    limit,
    offset,
  });
}
