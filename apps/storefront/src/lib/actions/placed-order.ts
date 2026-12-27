"use server";

import { getPlacedOrder } from "../order.ts";
import type { PlacedState } from "../placed-order-watch.ts";

/**
 * Whether the confirmation page would show the placed order now (issue 2109). "ready" also when
 * there is nothing to wait for any more (no order for this visitor): the page then says so.
 */
export async function placedOrderState(): Promise<PlacedState> {
  try {
    const placed = await getPlacedOrder();
    return placed && !placed.order ? "waiting" : "ready";
  } catch (err) {
    console.error("placed order: state not read", err);
    return "waiting";
  }
}
