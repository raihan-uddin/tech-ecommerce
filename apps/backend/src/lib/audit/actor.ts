import type { AuthenticatedMedusaRequest, MedusaRequest } from "@medusajs/framework/http";
import { peekStaffAccess } from "../rbac/guard";
import type { AuditActor } from "./record";

/** The audit actor for an admin request: user, role at the time, IP and user agent. */
export function auditActor(req: MedusaRequest): AuditActor {
  const auth = (req as AuthenticatedMedusaRequest).auth_context;
  const apiKey = auth?.actor_type === "api-key";
  return {
    user_id: auth?.actor_id ?? null,
    role: apiKey ? "api-key" : (peekStaffAccess(req)?.role ?? null),
    ip: req.ip ?? null,
    user_agent: req.get("user-agent") ?? null,
  };
}
