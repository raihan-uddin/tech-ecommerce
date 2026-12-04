"use client";

import { Button, QuantityStepper } from "@technova/ui";
import { IconHeart, IconTrash, IconX } from "@technova/ui/icons";
import { startTransition, useActionState, useEffect, useState } from "react";
import { clearCart, removeLine, updateLine, type LineState } from "../../lib/actions/cart.ts";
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
 * Quantity stepper (and optional inline Remove) for one cart line (T-06 198:6717, M07 30:15012;
 * #199/#201/#908). A change posts the new quantity at once; the page re-renders with Medusa's
 * totals. Medusa refuses a quantity above stock, which shows the stock message. The cart drawer
 * passes `onCart` to show the cart each change returns (issue 763).
 */
export function CartLineControls({
  lineId,
  quantity,
  labels,
  onCart,
  size = "md",
  showRemove = true,
}: {
  lineId: string;
  quantity: number;
  labels: CartLineLabels;
  /** Called with the cart after each saved change. Must be stable (a state setter). */
  onCart?: (cart: CartView) => void;
  /** Stepper size: `compact` (97×38, T-06/drawer) or `md` (default). */
  size?: "md" | "compact";
  /** Whether to render the trash button beside the stepper (false when it sits in its own column). */
  showRemove?: boolean;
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
            size={size}
            onChange={(q) => {
              const fd = new FormData();
              fd.set("line_id", lineId);
              fd.set("quantity", String(q));
              startTransition(() => update(fd));
            }}
          />
        </div>
        {showRemove ? (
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
        ) : null}
      </div>
      <p role="status" className="text-caption text-status-danger-text empty:hidden">
        {failed === "stock" ? labels.stock : failed === "error" ? labels.error : null}
      </p>
    </div>
  );
}

/**
 * Standalone remove control for a cart line: either the 18 px trash icon in the table's last
 * column (T-06 198:6774) or the inline red "Remove" link under the product title (198:6762).
 */
export function CartLineRemove({
  lineId,
  label,
  variant = "icon",
  onCart,
}: {
  lineId: string;
  label: string;
  variant?: "icon" | "link";
  onCart?: (cart: CartView) => void;
}) {
  const [removed, remove, removing] = useActionState<LineState, FormData>(removeLine, {
    status: "idle",
  });
  useCartPending(removing);
  useEffect(() => {
    if (removed.cart) {
      publishCart(removed.cart);
      onCart?.(removed.cart);
    }
  }, [removed, onCart]);

  return (
    <form action={remove}>
      <input type="hidden" name="line_id" value={lineId} />
      {variant === "icon" ? (
        <button
          type="submit"
          aria-label={label}
          disabled={removing}
          className="tap-target inline-flex size-5 items-center justify-center rounded-xs text-fg-muted hover:text-status-danger-text focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-40"
        >
          <IconTrash size={18} />
        </button>
      ) : (
        <button
          type="submit"
          disabled={removing}
          className="inline-flex items-center gap-1 text-caption text-status-danger-text hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-40"
        >
          <IconX size={12} />
          {label}
        </button>
      )}
    </form>
  );
}

/** Inline "Move to wishlist" toggle in the cart line row (T-06 198:6761; full wishlist backend is separate). */
export function WishlistStubButton({ label, savedLabel }: { label: string; savedLabel: string }) {
  const [saved, setSaved] = useState(false);
  return (
    <button
      type="button"
      aria-pressed={saved}
      onClick={() => setSaved((s) => !s)}
      className="inline-flex items-center gap-1 text-caption text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
    >
      <IconHeart size={12} />
      {saved ? savedLabel : label}
    </button>
  );
}

/** "Clear Cart" action under the cart table (T-06 198:6825; #908). */
export function ClearCartButton({ label }: { label: string }) {
  const [cleared, clear, clearing] = useActionState<LineState, FormData>(clearCart, {
    status: "idle",
  });
  useCartPending(clearing);
  useEffect(() => {
    if (cleared.cart) publishCart(cleared.cart);
  }, [cleared]);
  return (
    <form action={clear}>
      <Button type="submit" variant="ghost" loading={clearing}>
        {label}
      </Button>
    </form>
  );
}
