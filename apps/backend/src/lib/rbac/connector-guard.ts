import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { connectorDef } from "../../modules/integrations/catalog";
import { auditActor } from "../audit/actor";
import { recordAuditWithRetry } from "../audit/record";
import { can, deny, peekStaffAccess, requestPath } from "./guard";
import { paramsOf } from "./route-table";

/**
 * Every write on `/admin/integrations/:slug` and below: a connector with `edit_requires`
 * (catalog.ts) needs that permission as well as the route's own. Runs after `rbacGuard` and
 * before the body is validated; a refusal is kept in the activity log.
 */
export async function connectorGuard(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  if (req.method === "GET" || req.method === "HEAD") return next();
  const path = requestPath(req);
  if (!path) return deny(req, res, "Malformed path", [], 400);
  const slug = paramsOf("/admin/integrations/:slug", path).slug;
  const required = slug ? connectorDef(slug)?.edit_requires : undefined;
  if (!slug || !required) return next();
  const access = peekStaffAccess(req);
  if (access && can(access, required)) return next();

  await recordAuditWithRetry(req.scope, {
    actor: auditActor(req),
    action: "integration.denied",
    entity_type: "integration_connector",
    entity_id: slug,
    after: { method: req.method, path, required },
  });
  return deny(req, res, "Your role cannot change this connector.", [required]);
}
