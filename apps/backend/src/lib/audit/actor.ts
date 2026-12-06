import { AsyncLocalStorage } from "node:async_hooks";
import type {
  AuthenticatedMedusaRequest,
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { peekStaffAccess } from "../rbac/guard";
import type { AuditActor } from "./record";

const SYSTEM_ACTOR: AuditActor = { user_id: null, role: null };
const actorStore = new AsyncLocalStorage<AuditActor>();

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

/** Runs `fn` with `actor` bound for workflow hooks invoked during an admin HTTP request. */
export function runWithAuditActor<T>(actor: AuditActor, fn: () => T): T {
  return actorStore.run(actor, fn);
}

/** The staff actor of the active HTTP request, or the system actor for non-HTTP workflows. */
export function currentAuditActor(): AuditActor {
  return actorStore.getStore() ?? SYSTEM_ACTOR;
}

/** Binds the request's staff actor so workflow hooks (e.g. automatic redirects) audit who ran them. */
export function bindAuditActor(req: MedusaRequest, _res: MedusaResponse, next: MedusaNextFunction) {
  runWithAuditActor(auditActor(req), () => next());
}
