import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { fulfilmentType } from "../../lib/email/order-emails";
import { restoreOrderMetadataKey, writeOrderMetadataKey } from "../../lib/order-metadata";
import { milestonesOf, type OrderMilestones } from "../../lib/order-tracking";

// Delivery milestones on an order (issue 789): packed and the estimated day of delivery, in
// `metadata.tracking`. "Out for delivery" is entered on the parcel now (issue 483,
// lib/parcel-events.ts); an older order's own mark can only be cleared here. The server sets the times and who set them (`*_by`, a staff
// id the store routes never return); the route holds the order's metadata lock (issue 1539). Refused on a cancelled or
// delivered order and on a store pickup. Audited with the three milestone fields only (no staff ids, no customer data).

type Input = {
  order_id: string;
  /** true sets the time now (kept when already set); false clears it. */
  packed?: boolean;
  /** Only to clear an older order's mark. */
  out_for_delivery?: false;
  /** A Dhaka day, YYYY-MM-DD (checked by the route); null clears it. */
  eta?: string | null;
  actor: AuditActor;
};

type OrderRow = {
  id: string;
  status: string;
  metadata: Record<string, unknown> | null;
  fulfillments?: ({ delivered_at?: unknown; canceled_at?: unknown } | null)[];
  shipping_methods?: { shipping_option_id?: string | null }[];
};

const updateTrackingStep = createStep(
  "update-order-tracking",
  async (input: Input, { container }) => {
    const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "order",
      fields: [
        "id",
        "status",
        "metadata",
        "fulfillments.delivered_at",
        "fulfillments.canceled_at",
        "shipping_methods.shipping_option_id",
      ],
      filters: { id: input.order_id },
    });
    const order = data[0] as unknown as OrderRow | undefined;
    if (!order) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Order not found");
    if (order.status === "canceled") {
      throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "This order is cancelled.");
    }
    if ((order.fulfillments ?? []).some((f) => f?.delivered_at && !f.canceled_at)) {
      throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "This order is already delivered.");
    }
    // A store pickup has its own "ready for pickup" step; the delivery timeline is for parcels.
    if ((await fulfilmentType(container, order)) === "pickup") {
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        "This is a store pickup order: use Ready for pickup instead.",
      );
    }
    const now = new Date().toISOString();
    const by = input.actor.user_id ?? null;
    // Re-read inside the order's metadata lock; only `metadata.tracking` is written (issue 1539).
    const { before: previous, after: next } = await writeOrderMetadataKey(
      container,
      order.id,
      "tracking",
      (current) => {
        const prev = (
          current && typeof current === "object" && !Array.isArray(current) ? current : {}
        ) as Record<string, unknown>;
        const next: Record<string, unknown> = { ...prev };
        if (input.packed === true && !prev.packed_at) {
          next.packed_at = now;
          next.packed_by = by;
        } else if (input.packed === false) {
          next.packed_at = null;
          next.packed_by = null;
        }
        if (input.out_for_delivery === false) {
          next.out_for_delivery_at = null;
          next.out_for_delivery_by = null;
        }
        if (input.eta !== undefined) next.eta = input.eta;
        return next;
      },
    );
    const before: OrderMilestones = milestonesOf({ tracking: previous });
    const after: OrderMilestones = milestonesOf({ tracking: next });
    return new StepResponse({ order_id: order.id, before, after }, { id: order.id, previous });
  },
  async (undo, { container }) => {
    if (!undo) return;
    await restoreOrderMetadataKey(container, undo.id, "tracking", undo.previous);
  },
);

/** Sets the milestones and writes the audit entry (fail-closed: no entry, no change). */
export const updateOrderTrackingWorkflow = createWorkflow(
  "update-order-tracking",
  (input: Input) => {
    const result = updateTrackingStep(input);
    recordAuditStep(
      transform({ input, result }, ({ input, result }) => ({
        actor: input.actor,
        action: "order.tracking",
        entity_type: "order",
        entity_id: result.order_id,
        before: result.before,
        after: result.after,
      })),
    );
    return new WorkflowResponse(result);
  },
);
