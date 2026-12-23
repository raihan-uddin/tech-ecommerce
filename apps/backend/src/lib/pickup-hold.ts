import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { SHOWROOM_PROVIDER } from "./seed-store";
import { pickupOptionIds } from "./store-pickup";

/**
 * Pickup hold time (issue 524): an unpaid "Pay at showroom" pickup order is held for the hours
 * set in Admin → Payments (`payments.pickup_hold_hours`), counted from when it was placed, or from
 * when the hold time was switched on (`payments.pickup_hold_since`) if that is later: switching
 * it on never cancels old orders at once. After that it is cancelled with Medusa's cancel-order
 * workflow, which releases its stock reservation. No value = never cancelled automatically.
 */

/**
 * The hold time in hours and when it was switched on, or null when none is set (or the saved
 * value cannot be read: without a switch-on time nothing expires).
 */
export async function pickupHold(
  container: MedusaContainer,
): Promise<{ hours: number; since: Date } | null> {
  const value = (await container
    .resolve<{ getSetting(key: string): Promise<unknown> }>("shop_settings")
    .getSetting("payments")) as { pickup_hold_hours?: unknown; pickup_hold_since?: unknown } | null;
  const hours = value?.pickup_hold_hours;
  if (typeof hours !== "number" || !Number.isInteger(hours) || hours < 1) return null;
  const since = new Date(
    typeof value?.pickup_hold_since === "string" ? value.pickup_hold_since : "",
  );
  return Number.isNaN(since.getTime()) ? null : { hours, since };
}

/**
 * `pickup_hold_since` for a `payments` value being saved: kept while the hold stays on (a change
 * of hours does not restart it), set to `now` when it goes from none to a number, and absent
 * while there is no hold. Whatever the request sent is ignored.
 */
export function nextHoldSince(
  previous: { pickup_hold_hours?: unknown; pickup_hold_since?: unknown } | null | undefined,
  hours: unknown,
  now = new Date(),
): string | undefined {
  if (typeof hours !== "number") return undefined;
  const kept = previous?.pickup_hold_since;
  return typeof previous?.pickup_hold_hours === "number" && typeof kept === "string"
    ? kept
    : now.toISOString();
}

/** Order fields `holdBlock` reads (query.graph on "order"). */
export const HOLD_FIELDS = [
  "id",
  "status",
  "is_draft_order",
  "created_at",
  "shipping_methods.shipping_option_id",
  "fulfillments.canceled_at",
  "payment_collections.payments.provider_id",
  "payment_collections.payments.captured_at",
  // A partial capture leaves `captured_at` empty.
  "payment_collections.payments.captures.id",
];

export type HoldRow = {
  id: string;
  status: string;
  is_draft_order?: boolean | null;
  created_at: string | Date;
  shipping_methods?: ({ shipping_option_id?: string | null } | null)[] | null;
  fulfillments?: ({ canceled_at?: unknown } | null)[] | null;
  payment_collections?:
    | ({
        payments?:
          | ({
              provider_id?: string | null;
              captured_at?: unknown;
              captures?: unknown[] | null;
            } | null)[]
          | null;
      } | null)[]
    | null;
};

/**
 * Why an order's hold cannot expire, or null when it can.
 * - `closed`: cancelled, completed, archived or a draft.
 * - `not_showroom`: not paid at the showroom only (cash on delivery, an online payment).
 * - `not_pickup`: a shipping method that is not store pickup (`pickup` = the pickup option ids).
 * - `paid`: a payment was captured, fully or in part.
 * - `fulfilled`: staff packed or handed it over (a fulfilment that is not cancelled).
 * - `held`: the hold time has not passed yet.
 */
export type HoldBlock = "closed" | "not_showroom" | "not_pickup" | "paid" | "fulfilled" | "held";

export function holdBlock(
  order: HoldRow,
  pickup: ReadonlySet<string>,
  cutoff: Date,
): HoldBlock | null {
  if (order.status !== "pending" || order.is_draft_order) return "closed";
  // Cancelled payments count too: a cancel that failed half-way leaves the payment cancelled,
  // and that order must still be found on the next try.
  const payments = (order.payment_collections ?? []).flatMap((c) => c?.payments ?? []);
  if (!payments.length || payments.some((p) => p?.provider_id !== SHOWROOM_PROVIDER)) {
    return "not_showroom";
  }
  const options = (order.shipping_methods ?? []).map((m) => m?.shipping_option_id ?? "");
  if (!options.length || options.some((id) => !pickup.has(id))) return "not_pickup";
  if (payments.some((p) => p?.captured_at || (p?.captures?.length ?? 0) > 0)) return "paid";
  if ((order.fulfillments ?? []).some((f) => f && !f.canceled_at)) return "fulfilled";
  if (new Date(order.created_at).getTime() >= cutoff.getTime()) return "held";
  return null;
}

/** The order as `holdBlock` reads it, with the pickup option ids among its shipping methods. */
export async function loadHold(
  container: MedusaContainer,
  orderId: string,
): Promise<{ order: HoldRow | undefined; pickup: Set<string> }> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: HOLD_FIELDS,
    filters: { id: orderId },
  });
  const order = data[0] as unknown as HoldRow | undefined;
  const options = (order?.shipping_methods ?? [])
    .map((m) => m?.shipping_option_id)
    .filter((id): id is string => !!id);
  return { order, pickup: await pickupOptionIds(container, options) };
}
