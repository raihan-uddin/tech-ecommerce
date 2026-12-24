import type { MedusaResponse } from "@medusajs/framework/http";
import type { AuditActor } from "../../../lib/audit/record";

/** Settling a payment is a person's decision: an API key gets a 403. True when refused. */
export function refuseUnlessStaff(actor: AuditActor, res: MedusaResponse): boolean {
  if (actor.user_id && actor.role !== "api-key") return false;
  res.status(403).json({ type: "not_allowed", message: "Only signed-in staff can do this." });
  return true;
}
