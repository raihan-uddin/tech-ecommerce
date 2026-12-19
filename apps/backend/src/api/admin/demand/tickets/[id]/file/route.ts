import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { auditActor } from "../../../../../../lib/audit/actor";
import { recordAudit } from "../../../../../../lib/audit/record";
import { DEMAND_MODULE } from "../../../../../../modules/demand";
import type DemandModuleService from "../../../../../../modules/demand/service";

const SERVED_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);

/**
 * GET /admin/demand/tickets/:id/file (`demand.view` and `customers.view`, #851). The private
 * file, streamed through the backend as a download (`Content-Disposition: attachment`, never
 * cached, no referrer). No storage URL or key leaves the API, so there is no link to share or
 * leak. Audited `demand.ticket.file_download` with the ticket id only, before the file is sent:
 * if the entry cannot be written, nothing is sent. Roles that can see the demand board but not
 * customer details get 403.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const id = req.params.id!;
  const ticket = await req.scope
    .resolve<DemandModuleService>(DEMAND_MODULE)
    .retrieveContactTicket(id);
  const key = ticket.attachment_key;
  if (!key) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, "This ticket has no file.");
  }
  const bytes = await req.scope.resolve(Modules.FILE).getAsBuffer(key);
  await recordAudit(req.scope, {
    actor: auditActor(req),
    action: "demand.ticket.file_download",
    entity_type: "contact_ticket",
    entity_id: ticket.id,
  });
  const mime = ticket.attachment_mime ?? "";
  // The name was sanitised on upload (letters, digits, `._ -` and the checked extension).
  const name = (ticket.attachment_name ?? "attachment").replace(/["\\\r\n]/g, "_");
  res.setHeader("Content-Type", SERVED_TYPES.has(mime) ? mime : "application/octet-stream");
  res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
  res.setHeader("Content-Length", String(bytes.length));
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.status(200).end(bytes);
}
