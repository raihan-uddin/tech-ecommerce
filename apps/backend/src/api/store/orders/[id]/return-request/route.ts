import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { z } from "@medusajs/framework/zod";
import { orderAlertRecipients, queueEmail } from "../../../../../lib/email/order-emails";
import { withOrderMetadataLock } from "../../../../../lib/order-metadata";
import {
  ownOrderForReturn,
  RETURN_NOTE_MAX,
  returnReasons,
  returnView,
  returnWindowDays,
} from "../../../../../lib/order-return";
import { customerReturnRequestWorkflow } from "../../../../../workflows/orders/customer-return-request";

export const ReturnRequestBody = z
  .object({
    items: z
      .array(
        z
          .object({ id: z.string().min(1).max(100), quantity: z.number().int().min(1).max(999) })
          .strict(),
      )
      .min(1)
      .max(50),
    reason_id: z.string().min(1).max(100),
    note: z.string().max(RETURN_NOTE_MAX).nullish(),
  })
  .strict();

/** The staff "new order" recipients hear about it (template staff-return-request). */
async function tellStaff(scope: MedusaContainer, orderId: string, returnId: string) {
  for (const to of await orderAlertRecipients(scope)) {
    await queueEmail(scope, {
      to,
      template: "staff-return-request",
      ref: { order_id: orderId, locale: "en" },
      idempotency_key: `staff-return-request:${returnId}:${to.toLowerCase()}`,
      trigger: "order.return_request",
    });
  }
}

const notFound = (res: MedusaResponse) =>
  res.status(404).json({ type: "not_found", message: "Order not found" });

const invalid = (res: MedusaResponse, message: string) =>
  res.status(400).json({ type: "invalid_data", message });

/**
 * GET /store/orders/:id/return-request (issue 230): what the signed-in customer may return from
 * their own order now. Anyone else, and an unknown id, gets 404.
 * `{return_request: {eligible, block, window_days, deadline, requested, items, reasons}}`:
 * `block` says why not (lib/order-return.ts); `items` and `reasons` are empty unless eligible.
 */
export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "no-store");
  const order = await ownOrderForReturn(req.scope, req.params.id!, req.auth_context.actor_id);
  if (!order) return void notFound(res);
  const view = returnView(order, await returnWindowDays(req.scope));
  res.json({
    return_request: {
      eligible: view.block === null,
      block: view.block,
      window_days: view.window_days,
      deadline: view.deadline,
      requested: view.requested,
      items: view.items,
      reasons: view.block ? [] : await returnReasons(req.scope),
    },
  });
}

/**
 * POST /store/orders/:id/return-request {items: [{id, quantity}], reason_id, note?} (issue 230):
 * the signed-in customer asks to return delivered items of their own order. Rate-limited in
 * middlewares.ts. Checked under the order's lock, which staff routes that begin a change also take
 * (lib/order-route-guards.ts), so two requests, or a request and a staff change, never both open.
 * - 200 `{return: {id, status: "open"}}`: a native return, open and not confirmed: staff confirm
 *   or cancel it in the admin. No total, payment or stock changes, and staff are emailed.
 * - 404: not this customer's order.
 * - 409 `{code: "return_not_allowed", reason}`: `not_offered`, `not_delivered`, `window_closed`,
 *   `nothing_left`, `request_pending` (their own request is waiting), `change_open` (staff have a
 *   change open on the order) or `request_limit` (staff cancelled two requests: call the shop).
 * - 400: an item that is not on the order, more than can still be returned, or an unknown reason.
 */
export async function POST(
  req: AuthenticatedMedusaRequest<z.infer<typeof ReturnRequestBody>>,
  res: MedusaResponse,
) {
  res.setHeader("Cache-Control", "no-store");
  const id = req.params.id!;
  const customerId = req.auth_context.actor_id;
  if (!(await ownOrderForReturn(req.scope, id, customerId))) return void notFound(res);
  const { items, reason_id } = req.validatedBody;
  const note = req.validatedBody.note?.trim() || null;

  const returnId = await withOrderMetadataLock(req.scope, id, async () => {
    // Read inside the lock: another request may have taken the units since.
    const order = (await ownOrderForReturn(req.scope, id, customerId))!;
    const view = returnView(order, await returnWindowDays(req.scope));
    if (view.block) {
      res.status(409).json({
        type: "not_allowed",
        code: "return_not_allowed",
        reason: view.block,
        message: "A return cannot be requested for this order.",
      });
      return;
    }
    const left = new Map(view.items.map((i) => [i.id, i.returnable_quantity]));
    if (new Set(items.map((i) => i.id)).size !== items.length) {
      return void invalid(res, "An item is listed twice.");
    }
    if (items.some((i) => i.quantity > (left.get(i.id) ?? 0))) {
      return void invalid(res, "An item cannot be returned in that quantity.");
    }
    if (!(await returnReasons(req.scope)).some((r) => r.id === reason_id)) {
      return void invalid(res, "Unknown return reason.");
    }
    const { result } = await customerReturnRequestWorkflow(req.scope).run({
      input: {
        order_id: id,
        customer_id: customerId,
        location_id: view.location_id,
        reason_id,
        note,
        items,
      },
    });
    return result;
  });
  if (!returnId) return; // refused above
  await tellStaff(req.scope, id, returnId);
  res.json({ return: { id: returnId, status: "open" } });
}
