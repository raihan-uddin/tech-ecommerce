"use client";

import { Button, QuantityStepper } from "@technova/ui";
import { IconTrash, IconX } from "@technova/ui/icons";
import { startTransition, useActionState, useEffect, useRef } from "react";
import {
  clearCart,
  removeLine,
  removePackage,
  updateLine,
  type LineState,
} from "../../lib/actions/cart.ts";
import { safeAction } from "../../lib/safe-action.ts";
import { publishCart } from "../../lib/cart-summary.ts";
import type { CartLineView, CartView } from "../../lib/cart-view.ts";
import { lineChangeEvent } from "../../lib/analytics.ts";
import { track } from "../analytics/track.ts";
import { useCartPending } from "./CartPending.tsx";

/** `at` puts the stepper back on the quantity the cart has. */
const lineFailed = (): LineState => ({ status: "error", at: Date.now() });

export interface CartLineLabels {
  quantity: string;
  decrease: string;
  increase: string;
  remove: string;
  error: string;
  stock: string;
  /** "m" after the stepper of a line sold by the metre; omitted otherwise. */
  unit?: string;
}

/**
 * GA4 (issue 552): compare the line's quantity in the cart the change returned with the one the
 * change started from (a line that is gone counts as 0).
 */
function reportChange(
  line: CartLineView | undefined,
  before: number,
  cart: CartView,
  lineId: string,
): number {
  const after = cart.items.find((l) => l.id === lineId)?.quantity ?? 0;
  const e = line ? lineChangeEvent(line, before, after) : null;
  if (e) track(e.name, e.params);
  return after;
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
  min = 1,
  step = 1,
  max,
  labels,
  onCart,
  size = "md",
  showRemove = true,
  gaLine,
}: {
  lineId: string;
  quantity: number;
  /** The line, for GA4 add_to_cart / remove_from_cart on a change (issue 552). */
  gaLine?: CartLineView | undefined;
  /** A line sold by the metre: the least it can hold and what a press adds (issue 840). */
  min?: number | undefined;
  step?: number | undefined;
  /**
   * The most the line can hold when it no longer fits the stock. One press of − goes straight
   * there: Medusa refuses every quantity above it, so a line of 5 with 2 left could not go down.
   */
  max?: number | undefined;
  labels: CartLineLabels;
  /** Called with the cart after each saved change. Must be stable (a state setter). */
  onCart?: (cart: CartView) => void;
  /** Stepper size: `compact` (97×38, T-06/drawer) or `md` (default). */
  size?: "md" | "compact";
  /** Whether to render the trash button beside the stepper (false when it sits in its own column). */
  showRemove?: boolean;
}) {
  const [updated, update, updating] = useActionState<LineState, FormData>(
    safeAction(updateLine, lineFailed),
    {
      status: "idle",
    },
  );
  const [removed, remove, removing] = useActionState<LineState, FormData>(
    safeAction(removeLine, lineFailed),
    {
      status: "idle",
    },
  );
  // Checkout waits while this line is saving (#758).
  useCartPending(updating || removing);
  // The line's last saved quantity, for GA4's difference: the server's, then each change's answer
  // (the cart page re-renders with the new quantity only a moment later).
  const known = useRef(quantity);
  useEffect(() => {
    known.current = quantity;
  }, [quantity]);
  useEffect(() => {
    if (updated.cart) {
      publishCart(updated.cart);
      onCart?.(updated.cart);
      known.current = reportChange(gaLine, known.current, updated.cart, lineId);
    }
    // `gaLine` and `lineId` are read when a change lands, not a reason to report again.
  }, [updated, onCart]);
  useEffect(() => {
    if (removed.cart) {
      publishCart(removed.cart);
      onCart?.(removed.cart);
      known.current = reportChange(gaLine, known.current, removed.cart, lineId);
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
            min={min}
            step={step}
            max={max ?? (labels.unit ? 999 : 99)}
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
        {labels.unit ? (
          <span data-testid="line-unit" className="text-body text-fg-secondary">
            {labels.unit}
          </span>
        ) : null}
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
  error,
  onCart,
  gaLine,
}: {
  lineId: string;
  /** The line, for GA4 remove_from_cart (issue 552). */
  gaLine?: CartLineView | undefined;
  label: string;
  /** Shown in a status line when the removal fails, so it is never silent. */
  error: string;
  variant?: "icon" | "link";
  onCart?: (cart: CartView) => void;
}) {
  const [removed, remove, removing] = useActionState<LineState, FormData>(
    safeAction(removeLine, lineFailed),
    {
      status: "idle",
    },
  );
  useCartPending(removing);
  useEffect(() => {
    if (removed.cart) {
      publishCart(removed.cart);
      onCart?.(removed.cart);
      if (gaLine) reportChange(gaLine, gaLine.quantity, removed.cart, lineId);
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
      <p role="status" className="text-caption text-status-danger-text empty:hidden">
        {removed.status === "error" ? error : null}
      </p>
    </form>
  );
}

/** "Clear Cart" action under the cart table (T-06 198:6825; #908). */
export function ClearCartButton({ label, error }: { label: string; error: string }) {
  const [cleared, clear, clearing] = useActionState<LineState, FormData>(
    safeAction(clearCart, lineFailed),
    {
      status: "idle",
    },
  );
  useCartPending(clearing);
  useEffect(() => {
    if (cleared.cart) publishCart(cleared.cart);
  }, [cleared]);
  return (
    <form action={clear} className="flex flex-col items-end gap-1">
      <Button type="submit" variant="ghost" loading={clearing}>
        {label}
      </Button>
      <p role="status" className="text-caption text-status-danger-text empty:hidden">
        {cleared.status === "error" ? error : null}
      </p>
    </form>
  );
}

/** "Remove package" on a builder package's group (P-09, issue 594): every part goes at once. */
export function RemovePackageButton({
  packageId,
  label,
  accessibleLabel,
  error,
  onCart,
}: {
  packageId: string;
  label: string;
  /** Names the package ("Remove package: CCTV package · Home · 4 cameras"). */
  accessibleLabel: string;
  error: string;
  onCart?: (cart: CartView) => void;
}) {
  const [removed, remove, removing] = useActionState<LineState, FormData>(
    safeAction(removePackage, lineFailed),
    {
      status: "idle",
    },
  );
  useCartPending(removing);
  useEffect(() => {
    if (removed.cart) {
      publishCart(removed.cart);
      onCart?.(removed.cart);
    }
  }, [removed, onCart]);
  return (
    <form action={remove} className="flex flex-col items-end gap-1">
      <input type="hidden" name="package_id" value={packageId} />
      <button
        type="submit"
        aria-label={accessibleLabel}
        disabled={removing}
        className="tap-target inline-flex min-h-10 items-center text-body font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-40"
      >
        {label}
      </button>
      <p role="status" className="text-caption text-status-danger-text empty:hidden">
        {removed.status === "error" ? error : null}
      </p>
    </form>
  );
}
