import type {
  AuthenticatedMedusaRequest,
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { STAFF_RBAC_MODULE } from "../../modules/staff-rbac";
import type StaffRbacModuleService from "../../modules/staff-rbac/service";
import type { StaffAccess } from "../../modules/staff-rbac/service";
import { auditActor } from "../audit/actor";
import { recordAuditWithRetry } from "../audit/record";
import { hasValidPath } from "../plain-path";
import { TWO_FACTOR_MESSAGE, twoFactorStep } from "../staff/two-factor";
import { issuedBeforeRevoke, type StaffSession } from "../staff/session-revocation";
import { sessionProblem } from "../staff/sessions";
import { OWNER_ROLE } from "./matrix";
import { missingRights } from "./product-write";
import { fileNeed, findRule, paramsOf, resolveNeed, type ResolvedNeed } from "./route-table";
import { maySelectBy, visibleFields } from "./answer-fields";

/**
 * Response fields that carry cost price or margin. They are removed from every admin response
 * (at any depth) for a role without `cost.view` (#285). Core Medusa never returns them (cost has
 * no module link); this is the safety net for our own routes and anything added later.
 */
export const COST_FIELDS = new Set([
  "cost_amount",
  "margin_pct",
  "margin",
  "variant_cost",
  // A sale campaign's settings (lib/price-campaign.ts CAMPAIGN_KEY): only for roles that can use
  // campaigns, which need cost.view (rbac/route-table.ts).
  "price_campaign",
]);

/**
 * List limits for roles without `customers.export` (#285, product-owner decision M2): at most
 * 50 rows a page and no rows past the first 200, on the customer, order and draft-order lists.
 */
export const LIST_PAGE_CAP = 50;
export const LIST_DEPTH_CAP = 200;
const CAPPED_LISTS = ["/admin/customers", "/admin/orders", "/admin/draft-orders"];

/** Reading notifications on channels other than `feed` (customer emails) needs both. */
export const NON_FEED_KEYS = ["customers.view", "orders.view"];

/** Admin paths Medusa serves without a signed-in user; anything else without one is refused. */
// The login page's shop name and logo (api/admin/login-brand): read before anyone signs in.
export const PUBLIC_ADMIN_PATHS = [
  "/admin/invites/accept",
  "/admin/feature-flags",
  "/admin/login-brand",
];

/**
 * All that stays open to someone whose role requires two-factor authentication until they have it
 * (issue 289): who they are, and the shop's name, without which the admin shell does not draw.
 * The set-up itself is Medusa's own /auth/mfa.
 */
const BEFORE_TWO_FACTOR = ["/admin/users/me", "/admin/me/permissions", "/admin/stores"];

export function stripCost(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripCost);
  if (value && typeof value === "object" && !(value instanceof Date)) {
    // Values with their own JSON form (Medusa's BigNumber) go out as JSON.stringify would send
    // them; rebuilding them key by key leaks their internals instead of the number (#793).
    const json = (value as { toJSON?: () => unknown }).toJSON;
    if (typeof json === "function") return stripCost(json.call(value));
    // A shortened log entry (audit/record.ts storable) keeps its start as text, which no field
    // rule can see into: without cost.view, only that it was shortened and its size.
    const shortened = (value as { _truncated?: unknown })._truncated === true;
    return Object.fromEntries(
      Object.entries(value)
        .filter(([k]) => !COST_FIELDS.has(k) && !(shortened && k === "head"))
        .map(([k, v]) => [k, stripCost(v)]),
    );
  }
  return value;
}

/** The `private/…` key inside a stored file URL (presigned, `r2-private://` or local), or null. */
export function privateKeyFromUrl(url: unknown): string | null {
  if (typeof url !== "string") return null;
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    return null;
  }
  const at = pathname.indexOf("/private/");
  if (at < 0) return null;
  try {
    return decodeURIComponent(pathname.slice(at + 1));
  } catch {
    return null;
  }
}

/** Stable link for a private file: presigns a fresh URL on every click, after the key check. */
export const fileDownloadLink = (key: string) =>
  `/admin/files/download?id=${encodeURIComponent(key)}`;

/**
 * Notification payloads (at any depth): a `file` the user may not read is removed. Medusa's
 * export workflows notify every admin with the file's URL from creation time, which for a private
 * file expires after minutes; so for users who may read it, the URL becomes a stable admin link
 * that checks the export key and presigns a fresh URL when clicked.
 */
export function stripFiles(value: unknown, access: StaffAccess): unknown {
  if (Array.isArray(value)) return value.map((v) => stripFiles(v, access));
  if (!value || typeof value !== "object" || value instanceof Date) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (k === "file" && v && typeof v === "object") {
      const f = v as { id?: unknown; filename?: unknown; url?: unknown };
      const name = [f.id, f.filename, f.url].filter((x) => typeof x === "string").join(" ");
      if (!satisfies(access, fileNeed(name))) continue;
      const key = privateKeyFromUrl(f.url);
      out[k] = key ? { ...f, url: fileDownloadLink(key) } : f;
      continue;
    }
    out[k] = stripFiles(v, access);
  }
  return out;
}

export function can(access: StaffAccess, key: string): boolean {
  return access.role === OWNER_ROLE || access.permissions.includes(key);
}

/**
 * True when a location-scoped staff member (`location_id`, issue 752) names a location other than
 * their own. Staff who manage everyone (`staff.manage`) and unscoped staff are never limited.
 * Used for staff invites and role changes, and for stock writes (issue 1541).
 */
export function outsideOwnLocation(access: StaffAccess, locationId: string): boolean {
  return !can(access, "staff.manage") && !!access.location_id && access.location_id !== locationId;
}

/** The location part of a stock write: every named location is the staff member's own. */
function atOwnLocations(access: StaffAccess, need: { atLocations: string[]; unknown?: boolean }) {
  if (can(access, "staff.manage") || !access.location_id) return true;
  return !need.unknown && !need.atLocations.some((id) => outsideOwnLocation(access, id));
}

/** Whether `access` satisfies a resolved requirement. */
export function satisfies(access: StaffAccess, need: ResolvedNeed): boolean {
  if ("atLocations" in need) return satisfies(access, need.need) && atOwnLocations(access, need);
  if ("blocked" in need) return false;
  if (access.role === OWNER_ROLE) return true;
  if ("owner" in need) return false;
  if ("signedIn" in need) return true;
  if ("all" in need) return need.all.every((k) => can(access, k));
  if ("any" in need) return need.any.some((k) => can(access, k));
  return need.anyOf.some((group) => group.every((k) => can(access, k)));
}

/** Asked again and again by an open page. */
const ASKED_BY_ITSELF = ["/admin/notifications", "/admin/me/permissions"];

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

const TYPES: Record<number, string> = { 401: "unauthorized", 403: "not_allowed" };

/**
 * Refuses the request and logs one line for monitoring (`[rbac] denied …`; devops alerts on
 * bursts of it). Only ids, the role, the method, the path (no query string) and the keys: never
 * request bodies or personal data.
 */
export function deny(
  req: MedusaRequest,
  res: MedusaResponse,
  message: string,
  required: string[] = [],
  status = 403,
  code?: string,
) {
  const actor = (req as AuthenticatedMedusaRequest).auth_context;
  const role =
    peekStaffAccess(req)?.role ?? (actor?.actor_type === "user" ? "-" : (actor?.actor_type ?? "-"));
  const path = (req.originalUrl ?? req.url)
    .split("?")[0]!
    .replace(/[^\x21-\x7e]/g, "?")
    .slice(0, 200);
  req.scope
    .resolve(ContainerRegistrationKeys.LOGGER)
    .warn(
      `[rbac] denied user=${actor?.actor_id ?? "-"} role=${role} ${req.method} ${path} ` +
        `required=${required.join(",") || "-"} status=${status}`,
    );
  res.status(status).json({ type: TYPES[status] ?? "invalid_data", message, required, code });
}

function requiredKeys(need: ResolvedNeed): string[] {
  if ("atLocations" in need) return requiredKeys(need.need);
  if ("all" in need) return need.all;
  if ("any" in need) return need.any;
  if ("anyOf" in need) return need.anyOf.flat();
  return [];
}

/** `GET /admin/uploads/private%2F<name>`: a private file id, safe characters only. */
export const PRIVATE_UPLOAD_PATH = /^\/admin\/uploads\/private%2f[a-z0-9_-][a-z0-9._-]*$/i;

/**
 * The request path as the router sees it, or null when it is not valid (lib/plain-path.ts, asked
 * here too so this check stands on its own) or ambiguous. Encoded slashes or
 * dots, backslashes, `;` parameters and empty segments are refused, so the rule table and
 * Medusa's router can never disagree about which route a path is.
 */
export function requestPath(req: MedusaRequest): string | null {
  if (!hasValidPath(req)) return null;
  const raw = (req.originalUrl ?? req.url).split("?")[0]!;
  // One exception: reading a private file by its id, which contains one encoded "/" (#22).
  if (req.method === "GET" && PRIVATE_UPLOAD_PATH.test(raw)) return raw;
  if (/%2f|%2e|%5c|\\|;|\/\//i.test(raw)) return null;
  // Every segment must decode, as the router decodes it: rules then see the same ids (paramsOf).
  try {
    for (const segment of raw.split("/")) decodeURIComponent(segment);
  } catch {
    return null;
  }
  return raw.replace(/\/+$/, "") || "/";
}

/**
 * Deny-by-default permission check on every /admin/* request (#284). Runs after Medusa's own
 * authentication and before any route validation or handler.
 */
export async function rbacGuard(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  const path = requestPath(req);
  if (!path) return deny(req, res, "Malformed path", [], 400);

  const actor = (req as AuthenticatedMedusaRequest).auth_context;
  if (!actor?.actor_id) {
    // Only the routes Medusa itself serves without a login; everything else is refused.
    if (PUBLIC_ADMIN_PATHS.includes(path.toLowerCase())) return next();
    return deny(req, res, "Sign in first", [], 401);
  }
  // Secret API keys: nothing needs them at launch (security review L1).
  if (actor.actor_type !== "user")
    return deny(req, res, "Only staff accounts can use the admin API");

  // A deleted user's token must stop working at once (security review H1).
  const [user] = await req.scope
    .resolve(Modules.USER)
    .listUsers({ id: actor.actor_id }, { select: ["id"], take: 1 });
  if (!user) return deny(req, res, "This staff account no longer exists.");

  const access = await req.scope
    .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
    .getAccess(actor.actor_id);
  (req as unknown as WithAccess)[ACCESS] = access;

  if (access.disabled) return deny(req, res, "This staff account is switched off. Ask the Owner.");
  // Signed in before the account's sessions were ended (issue 290): sign in again.
  const session = (req as unknown as { session?: StaffSession }).session;
  const fromCookie = session?.auth_context === actor ? session : undefined;
  if (issuedBeforeRevoke(access.sessions_revoked_at, actor, fromCookie))
    return deny(req, res, "Your session has ended. Sign in again.", [], 401);
  // Idle for too long, or signed in too long ago (issue 288). What the admin asks by itself
  // (new notifications, and whether two-factor is set up by now) is not the person being there.
  const active = !(req.method === "GET" && ASKED_BY_ITSELF.includes(path.toLowerCase()));
  if (await sessionProblem(req, actor, { bearer: !fromCookie, active }))
    return deny(req, res, "Your session has ended. Sign in again.", [], 401);
  if (!access.role)
    return deny(req, res, "This account has no role yet. Ask the Owner to assign one.");
  if (
    access.mfa_required &&
    !(req.method === "GET" && BEFORE_TWO_FACTOR.includes(path.toLowerCase())) &&
    !PUBLIC_ADMIN_PATHS.includes(path.toLowerCase())
  ) {
    const step = await twoFactorStep(req.scope, actor);
    if (step) return deny(req, res, TWO_FACTOR_MESSAGE[step], [], 403, `two_factor_${step}`);
  }

  const rule = findRule(req.method, path);
  const need: ResolvedNeed = rule
    ? await resolveNeed(rule.need, {
        body: req.body,
        params: paramsOf(rule.path, path),
        scope: req.scope,
      })
    : { owner: true };
  if (!satisfies(access, need)) {
    if ("atLocations" in need && satisfies(access, need.need)) {
      // The keys are there; the location is not theirs (issue 1541). Kept in the activity log,
      // unless the request only has a mistake in it and names no other location.
      if (!need.invalid || need.atLocations.some((id) => outsideOwnLocation(access, id))) {
        await recordAuditWithRetry(req.scope, {
          actor: auditActor(req),
          action: "stock.location_denied",
          entity_type: "stock_location",
          entity_id: access.location_id ?? null,
          after: { method: req.method, path, locations: need.atLocations, unknown: !!need.unknown },
        });
      }
      if (need.invalid) {
        res.status(400).json({ type: "invalid_data", message: need.invalid });
        return;
      }
      return deny(req, res, "Your role can change stock at your own location only.");
    }
    if ("blocked" in need) {
      return deny(req, res, (access.role === OWNER_ROLE && need.ownerReads) || need.blocked);
    }
    // Someone who may edit products, but not the price or stock setting they changed (#287).
    if ("all" in need && need.all.includes("catalogue.edit") && can(access, "catalogue.edit")) {
      const missing = need.all.filter((k) => !can(access, k));
      return deny(req, res, missingRights(missing), missing);
    }
    return "owner" in need
      ? deny(req, res, "Only the Owner can do this.")
      : deny(req, res, `Your role (${access.role}) does not allow this.`, requiredKeys(need));
  }

  // A list answers only with data the role may view.
  if (access.role !== OWNER_ROLE) {
    const query = req.query as Record<string, unknown>;
    const may = (k: string) => can(access, k);
    if (!maySelectBy(path, query, may)) {
      return deny(req, res, `Your role (${access.role}) does not allow this.`);
    }
    const fields = visibleFields(path, query.fields, may);
    if (fields === undefined) delete query.fields;
    else query.fields = fields;
  }

  if (
    req.method === "GET" &&
    !can(access, "customers.export") &&
    CAPPED_LISTS.includes(path.toLowerCase())
  ) {
    const query = req.query as Record<string, unknown>;
    const limit = Number(query.limit ?? LIST_PAGE_CAP);
    const capped = limit > 0 && limit <= LIST_PAGE_CAP ? limit : LIST_PAGE_CAP;
    const offset = Number(query.offset ?? 0);
    if (!(offset >= 0) || offset + capped > LIST_DEPTH_CAP) {
      return deny(
        req,
        res,
        `Your role sees the first ${LIST_DEPTH_CAP} rows of this list only. Use search or filters.`,
        ["customers.export"],
      );
    }
    query.limit = String(capped);
  }
  if (!can(access, "cost.view")) {
    const json = res.json.bind(res);
    res.json = (body: unknown) => json(stripCost(body));
  }
  if (req.method === "GET" && /^\/admin\/notifications(\/|$)/i.test(path)) {
    // Core returns every non-feed notification (emails: recipient + data) to any admin, so other
    // channels need customer and order access; everyone else sees their feed only.
    if (!NON_FEED_KEYS.every((k) => can(access, k))) {
      const id = paramsOf("/admin/notifications/:id", path).id;
      if (id) {
        const row = await req.scope
          .resolve(Modules.NOTIFICATION)
          .retrieveNotification(id, { select: ["channel"] })
          .catch(() => null);
        if (row && row.channel !== "feed") {
          return deny(req, res, "Only staff with customer access can read this.", NON_FEED_KEYS);
        }
      } else {
        const query = req.query as Record<string, unknown>;
        if (
          (query.channel !== undefined && query.channel !== "feed") ||
          "$or" in query ||
          "$and" in query
        ) {
          return deny(req, res, "Only staff with customer access can read these.", NON_FEED_KEYS);
        }
        query.channel = "feed";
      }
    }
    const json = res.json.bind(res);
    res.json = (body: unknown) => json(stripFiles(body, access));
  }
  next();
}

/**
 * Defence in depth for money and data-export routes (security review C1): a middleware on the
 * exact route (Medusa matches it case-insensitively, like the handler) re-checks the key.
 */
export function requireKeys(...keys: string[]) {
  return (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
    const access = peekStaffAccess(req);
    if (!access || !keys.every((k) => can(access, k))) {
      return deny(req, res, "Your role does not allow this.", keys);
    }
    next();
  };
}

/** Medusa core's Enterprise RBAC routes (/rbac/*) are not used: the module is not installed. */
export function blockCoreRbac(_req: MedusaRequest, res: MedusaResponse) {
  res.status(404).json({ type: "not_found", message: "Not found" });
}
