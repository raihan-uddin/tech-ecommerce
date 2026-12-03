import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { matches } from "../rbac/route-table";
import { auditActor } from "./actor";
import { recordAuditWithRetry, type AuditInput } from "./record";

/**
 * Audit for core Medusa admin writes (#294): every non-GET /admin/* request that succeeds gets
 * an entry after the response (fail-open: retried, then an alert; the owner rule). Routes that
 * change prices, stock, order/payment status or tax take a before and after snapshot; the rest
 * record the request body as `after`.
 */

type Snapshot = {
  path: string;
  action: string | ((body: unknown) => string);
  entity_type: string;
  id: (params: string[]) => string; // entity id from the path's :params
  read: (container: MedusaContainer, id: string) => Promise<unknown>;
};

async function graphOne(container: MedusaContainer, entity: string, fields: string[], id: string) {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity,
    fields,
    filters: { id },
  });
  return data[0] ?? null;
}

const orderStatus = (c: MedusaContainer, id: string) =>
  graphOne(c, "order", ["status", "payment_status", "fulfillment_status"], id);

export const SNAPSHOTS: Snapshot[] = [
  {
    path: "/admin/products/:id/variants/:variant_id",
    action: (body) =>
      body && typeof body === "object" && "prices" in body ? "price.update" : "variant.update",
    entity_type: "product_variant",
    id: ([, v]) => v!,
    read: (c, id) =>
      graphOne(c, "product_variant", ["sku", "prices.amount", "prices.currency_code"], id),
  },
  {
    path: "/admin/inventory-items/:id/location-levels/:location_id",
    action: "stock.adjust",
    entity_type: "inventory_level",
    id: ([item, loc]) => `${item}:${loc}`,
    read: async (c, id) => {
      const [inventory_item_id, location_id] = id.split(":");
      const { data } = await c.resolve(ContainerRegistrationKeys.QUERY).graph({
        entity: "inventory_level",
        fields: ["stocked_quantity", "reserved_quantity", "incoming_quantity"],
        filters: { inventory_item_id, location_id },
      });
      return data[0] ?? null;
    },
  },
  {
    path: "/admin/orders/:id/*",
    action: "order.update",
    entity_type: "order",
    id: ([o]) => o!,
    read: orderStatus,
  },
  {
    path: "/admin/payments/:id/*",
    action: "payment.update",
    entity_type: "payment",
    id: ([p]) => p!,
    read: (c, id) => graphOne(c, "payment", ["amount", "captured_at", "canceled_at"], id),
  },
  {
    path: "/admin/payment-collections/:id/*",
    action: "payment_collection.update",
    entity_type: "payment_collection",
    id: ([p]) => p!,
    read: (c, id) => graphOne(c, "payment_collection", ["status", "amount", "captured_amount"], id),
  },
  {
    path: "/admin/tax-rates/:id",
    action: "tax_rate.update",
    entity_type: "tax_rate",
    id: ([t]) => t!,
    read: (c, id) => graphOne(c, "tax_rate", ["rate", "code", "name", "is_default"], id),
  },
];

/** Our routes audit inside their workflows (fail-closed); the middleware skips them. */
export const SELF_AUDITED = [
  "/admin/users/:id/role",
  "/admin/users/:id/disable",
  "/admin/users/:id/enable",
  "/admin/variants/:id/cost",
];

function params(pattern: string, path: string): string[] {
  const p = pattern.split("/").filter(Boolean);
  const s = path.split("/").filter(Boolean);
  return p.flatMap((seg, i) => (seg.startsWith(":") ? [decodeURIComponent(s[i]!)] : []));
}

const LITERAL = new Set(["export", "batch", "import", "imports"]);

/** `orders.cancel`, `products.update`, `customers.export` … from the method and path. */
export function genericAction(method: string, path: string) {
  const segs = path.split("/").filter(Boolean).slice(1); // drop "admin"
  const resource = segs[0] ?? "admin";
  const second = segs[1];
  const literal = second !== undefined && LITERAL.has(second);
  const verb =
    method === "DELETE"
      ? "delete"
      : segs.length === 1
        ? "create"
        : literal
          ? second
          : segs.length === 2
            ? "update"
            : segs[segs.length - 1]!;
  return {
    action: `${resource}.${verb}`,
    entity_type: resource,
    entity_id: literal ? null : (second ?? null),
  };
}

export async function auditCoreWrites(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return next();
  const path = (req.originalUrl ?? req.url).split("?")[0]!.replace(/\/+$/, "");
  if (SELF_AUDITED.some((p) => matches(p, path))) return next();

  const snap = SNAPSHOTS.find((s) => matches(s.path, path));
  const id = snap?.id(params(snap.path, path));
  const container = req.scope;
  // Read before the handler runs, so `before` is the state before this change.
  const before = snap ? await snap.read(container, id!).catch(() => null) : undefined;
  const actor = auditActor(req);
  const body = req.body;

  res.on("finish", () => {
    if (res.statusCode >= 400) return;
    void (async () => {
      const g = genericAction(req.method, path);
      const input: AuditInput = snap
        ? {
            actor,
            // /admin/orders/:id/cancel → order.cancel; fixed paths use their own action.
            action: snap.path.endsWith("/*")
              ? `${snap.entity_type}.${path.split("/").pop()}`
              : typeof snap.action === "function"
                ? snap.action(body)
                : snap.action,
            entity_type: snap.entity_type,
            entity_id: id,
            before,
            after: await snap.read(container, id!).catch(() => null),
          }
        : { actor, ...g, after: body };
      await recordAuditWithRetry(container, input);
    })();
  });
  next();
}
