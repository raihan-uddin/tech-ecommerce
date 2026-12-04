"use client";

import { QuantityStepper } from "@technova/ui";
import { IconTrash } from "@technova/ui/icons";
import { startTransition, useActionState, useEffect } from "react";
import { removeLine, updateLine, type LineState } from "../../lib/actions/cart.ts";
import { publishCart } from "../../lib/cart-summary.ts";
import type { CartView } from "../../lib/cart-view.ts";
import { useCartPending } from "./CartPending.tsx";

export interface CartLineLabels {
  quantity: string;
  decrease: string;
  increase: string;
  remove: string;
  error: string;
  stock: string;
}

/**
 * Quantity stepper and Remove for one cart line (T-06 198:6717, M07 30:15012; #199/#201). A change
 * posts the new quantity at once; the page re-renders with Medusa's totals. Medusa refuses a
 * quantity above stock, which shows the stock message. The cart drawer passes `onCart` to show the
 * cart each change returns (issue 763).
 */
export function CartLineControls({
  lineId,
  quantity,
  labels,
  onCart,
}: {
  lineId: string;
  quantity: number;
  labels: CartLineLabels;
  /** Called with the cart after each saved change. Must be stable (a state setter). */
  onCart?: (cart: CartView) => void;
}) {
  const [updated, update, updating] = useActionState<LineState, FormData>(updateLine, {
    status: "idle",
  });
  const [removed, remove, removing] = useActionState<LineState, FormData>(removeLine, {
    status: "idle",
  });
  // Checkout waits while this line is saving (#758).
  useCartPending(updating || removing);
  useEffect(() => {
    if (updated.cart) {
      publishCart(updated.cart);
      onCart?.(updated.cart);
    }
  }, [updated, onCart]);
  useEffect(() => {
    if (removed.cart) {
      publishCart(removed.cart);
      onCart?.(removed.cart);
    }
  }, [removed, onCart]);
  const failed = [updated.status, removed.status].find((s) => s !== "idle");
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <div aria-busy={updating || undefined}>
          <QuantityStepper
            // Reset to the server's value after every update (or a refused one).
            key={`${quantity}-${updated.at ?? 0}`}
            label={labels.quantity}
            decreaseLabel={labels.decrease}
            increaseLabel={labels.increase}
            defaultValue={quantity}
            disabled={updating || removing}
            onChange={(q) => {
              const fd = new FormData();
              fd.set("line_id", lineId);
              fd.set("quantity", String(q));
              startTransition(() => update(fd));
            }}
          />
        </div>
        <form action={remove}>
          <input type="hidden" name="line_id" value={lineId} />
          <button
            type="submit"
            aria-label={labels.remove}
            disabled={removing}
            className="tap-target inline-flex size-10 items-center justify-center rounded-button text-fg-secondary hover:text-status-danger-text focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-40"
          >
            <IconTrash size={18} />
          </button>
        </form>
      </div>
      <p role="status" className="text-caption text-status-danger-text empty:hidden">
        {failed === "stock" ? labels.stock : failed === "error" ? labels.error : null}
      </p>
    </div>
  );
}
