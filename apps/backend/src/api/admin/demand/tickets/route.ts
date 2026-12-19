import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { normalizeBdMobile } from "../../../../lib/bd-mobile";
import { DEMAND_MODULE } from "../../../../modules/demand";
import { TICKET_STATUSES } from "../../../../modules/demand/models/demand";
import type DemandModuleService from "../../../../modules/demand/service";
import { likePattern, listParams, seesContacts } from "../helpers";

/**
 * Fields of a contact ticket. Name, phone, email, the message, the order number and the
 * attachment name can identify the person, so they are omitted without `customers.view`.
 * The storage key is never sent: staff download through `GET /admin/demand/tickets/:id/file`.
 */
const TICKET_FIELDS = [
  "id",
  "ticket_number",
  "name",
  "phone",
  "email",
  "topic",
  "order_number",
  "message",
  "locale",
  "status",
  "staff_note",
  "attachment_name",
  "attachment_mime",
  "created_at",
] as const;

const PRIVATE = new Set([
  "name",
  "phone",
  "email",
  "order_number",
  "message",
  "attachment_name",
  "attachment_mime",
]);

type Row = Record<string, unknown> & { attachment_key?: string | null };

/** One ticket as this staff member may see it. */
export function presentTicket(row: Row, contacts: boolean) {
  const out: Record<string, unknown> = { has_attachment: !!row.attachment_key };
  for (const field of TICKET_FIELDS) {
    if (!contacts && PRIVATE.has(field)) continue;
    out[field] = row[field] ?? null;
  }
  return out;
}

/**
 * GET /admin/demand/tickets?status&q&limit&offset (`demand.view`, #851). Newest first.
 * Without `customers.view`, `q` matches the ticket number and topic only.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { status, q, limit, offset } = listParams(req.query, TICKET_STATUSES);
  const contacts = seesContacts(req);
  const filters: Record<string, unknown> = status ? { status } : {};
  if (q) {
    const like = likePattern(q);
    const phone = normalizeBdMobile(q);
    filters.$or = contacts
      ? [
          { ticket_number: { $ilike: like } },
          { topic: { $ilike: like } },
          { name: { $ilike: like } },
          { email: { $ilike: like } },
          { phone: { $ilike: likePattern(phone ?? q) } },
          { message: { $ilike: like } },
        ]
      : [{ ticket_number: { $ilike: like } }, { topic: { $ilike: like } }];
  }
  const [tickets, count] = await req.scope
    .resolve<DemandModuleService>(DEMAND_MODULE)
    .listAndCountContactTickets(filters, {
      select: [...TICKET_FIELDS, "attachment_key"],
      order: { created_at: "DESC" },
      take: limit,
      skip: offset,
    });
  res.json({
    tickets: tickets.map((row) => presentTicket(row as Row, contacts)),
    count,
    limit,
    offset,
  });
}
