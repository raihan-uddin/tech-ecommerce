import type {
  AuthenticatedMedusaRequest,
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { STAFF_RBAC_MODULE } from "../../modules/staff-rbac";
import type StaffRbacModuleService from "../../modules/staff-rbac/service";
import type { StaffAccess } from "../../modules/staff-rbac/service";
import { OWNER_ROLE } from "./matrix";
import { findRule, resolveNeed } from "./route-table";

/**
 * Response fields that carry cost price or margin. They are removed from every admin response
 * (at any depth) for a role without `cost.view` (#285). Core Medusa never returns them (cost has
 * no module link); this is the safety net for our own routes and anything added later.
 */
export const COST_FIELDS = new Set(["cost_amount", "margin_pct", "margin", "variant_cost"]);

/** Customer list page size for roles without `customers.export` (#285). */
export const CUSTOMER_LIST_CAP = 50;

export function stripCost(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripCost);
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([k]) => !COST_FIELDS.has(k))
        .map(([k, v]) => [k, stripCost(v)]),
    );
  }
  return value;
}

export function can(access: StaffAccess, key: string): boolean {
  return access.role === OWNER_ROLE || access.permissions.includes(key);
}

const ACCESS = Symbol("staffAccess");
type WithAccess = { [ACCESS]?: StaffAccess };

/** The signed-in staff member's access, as loaded by the guard. */
export function staffAccess(req: MedusaRequest): StaffAccess {
  const access = (req as unknown as WithAccess)[ACCESS];
  if (!access) throw new Error("staffAccess() used on a route the RBAC guard did not run on");
  return access;
}

/** Like staffAccess(), but undefined when the guard did not load it (API keys, public routes). */
export function peekStaffAccess(req: MedusaRequest): StaffAccess | undefined {
  return (req as unknown as WithAccess)[ACCESS];
}

function deny(res: MedusaResponse, message: string, required: string[] = []) {
  res.status(403).json({ type: "not_allowed", message, required });
}

/**
 * Deny-by-default permission check on every /admin/* request (#284). Runs after Medusa's own
 * authentication. Requests without a user (routes Medusa leaves public, such as accepting an
 * invite) pass through to Medusa's own checks.
 */
export async function rbacGuard(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  const actor = (req as AuthenticatedMedusaRequest).auth_context;
  if (!actor?.actor_id) return next();
  // Secret API keys can only be created by the Owner (api-keys is an Owner-only route).
  if (actor.actor_type === "api-key") return next();
  if (actor.actor_type !== "user") return deny(res, "Only staff accounts can use the admin API");

  const access = await req.scope
    .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
    .getAccess(actor.actor_id);
  (req as unknown as WithAccess)[ACCESS] = access;

  if (access.disabled) return deny(res, "This staff account is switched off. Ask the Owner.");
  if (!access.role) return deny(res, "This account has no role yet. Ask the Owner to assign one.");

  const path = (req.originalUrl ?? req.url).split("?")[0]!;
  const rule = findRule(req.method, path);
  const need = rule ? resolveNeed(rule.need, req.body) : { owner: true as const };
  const isOwner = access.role === OWNER_ROLE;
  if (!isOwner) {
    if ("owner" in need) return deny(res, "Only the Owner can do this.");
    if ("all" in need && !need.all.every((k) => can(access, k))) {
      return deny(res, `Your role (${access.role}) does not allow this.`, need.all);
    }
    if ("any" in need && !need.any.some((k) => can(access, k))) {
      return deny(res, `Your role (${access.role}) does not allow this.`, need.any);
    }
  }

  if (
    !can(access, "customers.export") &&
    req.method === "GET" &&
    /^\/admin\/customers\/?$/.test(path)
  ) {
    capListLimit(req, CUSTOMER_LIST_CAP);
  }
  if (!can(access, "cost.view")) {
    const json = res.json.bind(res);
    res.json = (body: unknown) => json(stripCost(body));
  }
  next();
}

/** Caps `limit` before Medusa's query validation reads it. */
function capListLimit(req: MedusaRequest, cap: number) {
  const query = req.query as Record<string, unknown>;
  const limit = Number(query.limit ?? cap);
  if (!(limit > 0 && limit <= cap)) query.limit = String(cap);
}

/** Medusa core's Enterprise RBAC routes (/rbac/*) are not used: the module is not installed. */
export function blockCoreRbac(_req: MedusaRequest, res: MedusaResponse) {
  res.status(404).json({ type: "not_found", message: "Not found" });
}
