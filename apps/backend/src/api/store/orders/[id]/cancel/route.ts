import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { orderAlertRecipients, queueEmail } from "../../../../../lib/email/order-emails";
import { ORDER_CANCEL_TOKEN_HEADER, validOrderCancelToken } from "../../../../../lib/order-access";
import {
  CANCEL_FIELDS,
  CANCEL_REASON_MAX,
  cancelBlock,
  customerCancelOf,
  type CancelRow,
  type CustomerCancel,
} from "../../../../../lib/order-cancel";
import { withOrderMetadataLock } from "../../../../../lib/order-metadata";
import { openOrderChange } from "../../../../../lib/order-return";
import {
  blockFromError,
  customerCancelOrderWorkflow,
} from "../../../../../workflows/orders/customer-cancel";

export const CancelOrderBody = z
  .object({ reason: z.string().max(CANCEL_REASON_MAX).nullish() })
  .strict();

type Row = CancelRow & {
  id: string;
  customer_id: string | null;
  is_draft_order: boolean;
  updated_at: string | Date;
  metadata: Record<string, unknown> | null;
};

async function load(scope: MedusaContainer, id: string): Promise<Row | undefined> {
  const { data } = await scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: ["id", "customer_id", "is_draft_order", "updated_at", ...CANCEL_FIELDS],
    filters: { id },
  });
  return data[0] as unknown as Row | undefined;
}

/** The staff "new order" recipients hear about it too (template staff-customer-cancel). */
async function tellStaff(scope: MedusaContainer, orderId: string, outcome: string) {
  for (const to of await orderAlertRecipients(scope)) {
    await queueEmail(scope, {
      to,
      template: "staff-customer-cancel",
      ref: { order_id: orderId, locale: "en" },
      idempotency_key: `staff-customer-cancel:${outcome}:${orderId}:${to.toLowerCase()}`,
      trigger: "order.customer_cancel",
    });
  }
}

/**
 * POST /store/orders/:id/cancel {reason?} (issue 1554): the order's signed-in customer, or a guest
 * with the token from the order lookup (`x-order-cancel-token`), cancels it before staff pack it.
 * Anyone else, and an unknown id, gets 404. Rate-limited in middlewares.ts.
 *
 * The check runs inside the order's metadata lock (issue 1539), the same lock staff take to mark
 * it packed, so a pack and a cancel at the same moment cannot both succeed.
 * - 200 `{order: {id, status: "canceled"}}`: cancelled with Medusa's cancel-order workflow.
 * - 409 `{code: "order_not_cancellable", reason}`: `canceled`, `packed`, `change_open` (staff
 *   have an edit, return or other change open on it) or `paid_online`. A paid
 *   online order is not refunded automatically: the request is recorded and staff are told.
 */
export async function POST(
  req: AuthenticatedMedusaRequest<z.infer<typeof CancelOrderBody>>,
  res: MedusaResponse,
) {
  res.setHeader("Cache-Control", "no-store");
  const id = req.params.id!;
  const customerId = req.auth_context?.actor_id || null;
  const found = await load(req.scope, id);
  // The guest token dies with any change to the order (its `updated_at` is in the MAC).
  const guest =
    !!found && validOrderCancelToken(id, found.updated_at, req.get(ORDER_CANCEL_TOKEN_HEADER));
  const own =
    !!found &&
    !found.is_draft_order &&
    (guest || (!!customerId && found.customer_id === customerId));
  if (!own) {
    res.status(404).json({ type: "not_found", message: "Order not found" });
    return;
  }
  const reason = req.validatedBody.reason?.trim() || null;
  const by: CustomerCancel["by"] =
    customerId && found.customer_id === customerId ? "customer" : "guest";

  const result = await withOrderMetadataLock(req.scope, id, async () => {
    // Read again inside the lock: staff may have packed it since.
    const order = (await load(req.scope, id))!;
    const block = cancelBlock(order);
    if (block === "paid_online" && !customerCancelOf(order.metadata)) {
      await customerCancelOrderWorkflow(req.scope).run({
        input: { order_id: id, by, reason, outcome: "requested" },
      });
      return { block, notify: "requested" } as const;
    }
    if (block) return { block } as const;
    // Core's cancel would cancel the payment and then fail on the open change. Staff routes that
    // begin a change take this same lock, so none can open one before the cancel is done.
    if (await openOrderChange(req.scope, id)) return { block: "change_open" } as const;
    try {
      await customerCancelOrderWorkflow(req.scope).run({
        input: {
          order_id: id,
          by,
          reason,
          outcome: "cancelled",
          ...(by === "customer" ? { customer_id: customerId! } : {}),
        },
      });
    } catch (err) {
      // A capture (core payment route, no lock) landed between the check and the cancel: the
      // workflow's own check refused and undid the record (security review L1).
      const late = blockFromError(err);
      if (late) return { block: late } as const;
      throw err;
    }
    return { block: null, notify: "cancelled" } as const;
  });

  if (result.notify) await tellStaff(req.scope, id, result.notify);
  if (result.block) {
    res.status(409).json({
      type: "not_allowed",
      code: "order_not_cancellable",
      reason: result.block,
      message:
        result.block === "paid_online"
          ? "This order was paid online. The shop has been told and will contact you."
          : result.block === "change_open"
            ? "We are already processing a change on this order. Please call us."
            : result.block === "canceled"
              ? "This order is already cancelled."
              : "This order is already packed and can no longer be cancelled.",
    });
    return;
  }
  res.json({ order: { id, status: "canceled" } });
}
