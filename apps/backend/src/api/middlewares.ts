import {
  authenticate,
  defineMiddlewares,
  validateAndTransformBody,
} from "@medusajs/framework/http";
import { UpdateAlertBody } from "./admin/demand/alerts/[id]/route";
import { UpdateRequestBody } from "./admin/demand/requests/[id]/route";
import { z } from "@medusajs/framework/zod";
import { CreateBrandBody, UpdateBrandBody } from "./admin/brands/validators";
import { SetProductAttributesBody } from "./admin/products/[id]/attributes/route";
import { CreateStaffInviteBody } from "./admin/staff/invites/route";
import { AssignRoleBody } from "./admin/users/[id]/role/route";
import { SetCostBody } from "./admin/variants/[id]/cost/route";
import { SetPriceInfoBody } from "./admin/variants/[id]/pricing/route";
import { StoreCreateAlert, StoreCreateRequest } from "./store/demand/validators";
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditCoreWrites } from "../lib/audit/core-writes";
import { rateLimit } from "../lib/rate-limit";
import { blockCoreRbac, rbacGuard, requireKeys } from "../lib/rbac/guard";
import { protectLastOwner } from "../lib/rbac/owners";

/**
 * Store product reads may request our linked catalogue data with `fields=` (#59, #299, #301).
 *
 * Medusa's core store product route validates `fields` against its own allow-list (and silently
 * drops anything else) before project middlewares run, so this middleware re-adds only fields
 * from the exact allowlist below. `<group>.*` is shorthand for that group's list; a wildcard is
 * never passed through. This matters because links are two-way: `brand.products.*` would walk
 * back to every product of the brand (drafts, other channels, raw prices). Cost price has no
 * link at all, so it can never be selected here.
 */
export const STORE_PRODUCT_LINK_FIELDS: Record<string, readonly string[]> = {
  brand: ["id", "name", "handle", "logo_url"],
  attribute_values: ["value_text", "value_list", "value_number", "value_bool"],
  "attribute_values.attribute": ["key", "label", "unit", "type"],
  "variants.price_info": ["call_for_price", "card_amount"],
};

const ALLOWED = new Set(
  Object.entries(STORE_PRODUCT_LINK_FIELDS).flatMap(([group, fields]) =>
    fields.map((f) => `${group}.${f}`),
  ),
);

export function linkedStoreFields(fieldsParam: unknown): string[] {
  if (typeof fieldsParam !== "string") return [];
  return fieldsParam.split(",").flatMap((raw) => {
    const f = raw.trim().replace(/^[+*]/, "");
    if (f.endsWith(".*")) {
      const group = f.slice(0, -2);
      return (STORE_PRODUCT_LINK_FIELDS[group] ?? []).map((x) => `${group}.${x}`);
    }
    return ALLOWED.has(f) ? [f] : [];
  });
}

function addLinkedFields(req: MedusaRequest, _res: MedusaResponse, next: MedusaNextFunction) {
  const extra = linkedStoreFields(req.query.fields);
  if (extra.length && req.queryConfig?.fields) {
    req.queryConfig.fields = [...new Set([...req.queryConfig.fields, ...extra])];
  }
  next();
}

/** Drops `email` from the invite-accept body, so the user is created with the invite's email. */
function inviteEmailOnly(req: MedusaRequest, _res: MedusaResponse, next: MedusaNextFunction) {
  for (const body of [req.body, (req as { validatedBody?: unknown }).validatedBody]) {
    if (body && typeof body === "object") delete (body as { email?: unknown }).email;
  }
  next();
}

/** Counts every demand form POST per IP before any parsing or DB work. */
const demandIpGuard = rateLimit({ name: "demand-any", windowSec: 600, perIp: 120 });

export default defineMiddlewares({
  routes: [
    // Staff permissions on every admin route, deny by default (#284, src/lib/rbac/route-table.ts).
    // Then audit every successful core write (#294, src/lib/audit/core-writes.ts).
    { matcher: "/admin/*", middlewares: [rbacGuard, auditCoreWrites] },
    { matcher: "/rbac/*", middlewares: [blockCoreRbac] },
    // Defence in depth on money and export routes: re-check the key on the exact route (C1).
    {
      matcher: "/admin/customers/export",
      methods: ["POST"],
      middlewares: [requireKeys("customers.export")],
    },
    {
      matcher: "/admin/payments/:id/refund",
      methods: ["POST"],
      middlewares: [requireKeys("refunds.create")],
    },
    {
      matcher: "/admin/orders/:id/credit-lines",
      methods: ["POST"],
      middlewares: [requireKeys("refunds.create")],
    },
    { matcher: "/admin/users/:id", methods: ["DELETE"], middlewares: [protectLastOwner] },
    {
      matcher: "/admin/users/:id/role",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(AssignRoleBody)],
    },
    {
      matcher: "/admin/brands",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(CreateBrandBody)],
    },
    {
      matcher: "/admin/brands/:id",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(UpdateBrandBody)],
    },
    {
      matcher: "/admin/products/:id/attributes",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(SetProductAttributesBody)],
    },
    // The product's brand (#299): POST /admin/products/:id {additional_data: {brand_id}}.
    {
      matcher: "/admin/products/:id",
      methods: ["POST"],
      additionalDataValidator: { brand_id: z.string().min(1).max(100).nullable().optional() },
    },
    {
      matcher: "/admin/staff/invites",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(CreateStaffInviteBody)],
    },
    // The new staff account always gets the invited email (the role is recorded per invite).
    { matcher: "/admin/invites/accept", methods: ["POST"], middlewares: [inviteEmailOnly] },
    {
      matcher: "/admin/variants/:id/pricing",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(SetPriceInfoBody)],
    },
    {
      matcher: "/admin/variants/:id/cost",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(SetCostBody)],
    },
    {
      matcher: "/admin/demand/alerts/:id",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(UpdateAlertBody)],
    },
    {
      matcher: "/admin/demand/requests/:id",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(UpdateRequestBody)],
    },
    // Public demand forms (#185, #186): a cheap per-IP cap on every POST (invalid ones too),
    // then no account needed (a signed-in customer is linked), validation, and per-IP and
    // per-contact limits on valid ones. Limits allow a shared mobile (CGNAT) IP.
    {
      matcher: "/store/demand/alerts",
      methods: ["POST"],
      middlewares: [
        demandIpGuard,
        authenticate("customer", ["session", "bearer"], { allowUnauthenticated: true }),
        validateAndTransformBody(StoreCreateAlert),
        rateLimit({
          name: "demand-alert",
          windowSec: 600,
          perIp: 30,
          perIdentifier: 10,
          identifiers: (req) => {
            const b = req.validatedBody as { email?: string; phone?: string };
            return [b.email, b.phone];
          },
        }),
      ],
    },
    {
      matcher: "/store/demand/requests",
      methods: ["POST"],
      middlewares: [
        demandIpGuard,
        authenticate("customer", ["session", "bearer"], { allowUnauthenticated: true }),
        validateAndTransformBody(StoreCreateRequest),
        rateLimit({
          name: "demand-request",
          windowSec: 600,
          perIp: 20,
          perIdentifier: 5,
          identifiers: (req) => {
            const b = req.validatedBody as { email?: string; phone?: string };
            return [b.email, b.phone];
          },
        }),
      ],
    },
    { matcher: "/store/products", methods: ["GET"], middlewares: [addLinkedFields] },
    { matcher: "/store/products/:id", methods: ["GET"], middlewares: [addLinkedFields] },
  ],
});
