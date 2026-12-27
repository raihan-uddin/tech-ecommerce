"use client";

import { Button, formatPrice } from "@technova/ui";
import { IconCheck } from "@technova/ui/icons";
import { useId, useState, useTransition } from "react";
import { applyCoupon, removeCoupon, type CouponState } from "../../lib/actions/cart.ts";
import { settle } from "../../lib/safe-action.ts";
import { useCartPending } from "./CartPending.tsx";

export interface CouponLabels {
  /** Name of the code box (also its placeholder). */
  field: string;
  apply: string;
  remove: string;
  /** "SAVE10 applied — you saved ৳320", for the cart's own coupon. */
  applied: string;
  invalid: string;
  expired: string;
  /** With `{amount}` where the minimum order goes. */
  minimum: string;
  notApplicable: string;
  /** A "Buy X Get Y" code, and not all its products are in the cart. */
  buyGet: string;
  /** Limited per customer: the shopper is not logged in. */
  login: string;
  /** The cart holds only products from an accepted quotation (issue 2054). */
  quotation: string;
  rate: string;
  failed: string;
  /** With `{code}`: the cart changed and the code no longer fits it, so it is gone. */
  dropped: string;
}

/**
 * Coupon field of the cart's Order Summary (T-06 198:6843-6849; issue 912). Figma draws it under
 * "Coupon | Gift Voucher | Points" tabs; only coupons exist, so there are no tabs. Empty: a code
 * box and Apply. Applied: the code in a success-coloured box, Remove, and what it saved. The
 * backend decides whether a code applies and computes the discount; the page re-renders with
 * Medusa's totals.
 */
export function CouponField({
  coupon,
  labels,
}: {
  /** The code on the cart, if any. */
  coupon?: string | undefined;
  /** From the server page: only the cart drawer's strings are sent to the browser. */
  labels: CouponLabels;
}) {
  const [code, setCode] = useState("");
  const [state, setState] = useState<CouponState>({ status: "idle" });
  const [pending, start] = useTransition();
  const errorId = useId();
  // A code that left the cart without Remove (the cart fell under its minimum, say) is named
  // (issue 2106): the discount never goes without a word.
  const [seen, setSeen] = useState(coupon);
  const [removing, setRemoving] = useState(false);
  const [dropped, setDropped] = useState<string>();
  if (seen !== coupon) {
    setSeen(coupon);
    setDropped(seen && !coupon && !removing ? seen : undefined);
    setRemoving(false);
  }
  // Checkout waits while the coupon is saving, like a quantity change (#758).
  useCartPending(pending);

  const run = (call: () => Promise<CouponState>) =>
    start(async () => {
      const next = await settle<CouponState>(call, () => ({
        status: "error",
        reason: "failed",
        at: Date.now(),
      }));
      setState(next);
      if (next.status === "error") setRemoving(false);
      if (next.status === "idle") setCode("");
    });
  const error =
    state.status !== "error"
      ? undefined
      : state.reason !== "minimum"
        ? labels[state.reason]
        : state.minimum
          ? labels.minimum.replace("{amount}", formatPrice(state.minimum))
          : labels.notApplicable;

  if (coupon) {
    return (
      <div data-testid="coupon" className="flex flex-col gap-3.5">
        <div className="flex items-start gap-2">
          <span
            data-testid="coupon-code"
            className="min-w-0 flex-1 truncate rounded-button border border-status-success px-3 py-2.5 text-body font-semibold text-fg-primary max-md:py-2.75"
          >
            {coupon}
          </span>
          <Button
            variant="secondary"
            loading={pending}
            onClick={() => {
              setRemoving(true);
              run(removeCoupon);
            }}
          >
            {labels.remove}
          </Button>
        </div>
        <p
          role="status"
          className="flex items-center gap-1.5 text-caption font-semibold text-status-success-text"
        >
          <IconCheck size={14} className="shrink-0" />
          {labels.applied}
        </p>
        {error ? (
          <p role="alert" className="text-caption text-status-danger-text">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  // The code box is drawn here, not with packages/ui's Input: 198:6844 is 42 px high with an
  // 8 px radius and a semibold value, which Input (44 or 46 px, radius 10 or 12) cannot give.
  return (
    <form
      data-testid="coupon"
      noValidate
      className="flex flex-col gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (code.trim()) run(() => applyCoupon(code));
      }}
    >
      <div className="flex items-start gap-2">
        <input
          aria-label={labels.field}
          placeholder={labels.field}
          name="coupon"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={64}
          value={code}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className={`min-h-11 w-full min-w-0 flex-1 rounded-button border bg-surface-card px-3 py-2.5 text-body font-semibold text-fg-primary outline-none placeholder:font-normal placeholder:text-fg-muted focus:shadow-focus md:min-h-0 ${
            error ? "border-status-danger" : "border-line-strong focus:border-brand-primary"
          }`}
          onChange={(e) => {
            setCode(e.target.value);
            setDropped(undefined);
            if (state.status === "error") setState({ status: "idle" });
          }}
        />
        <Button type="submit" loading={pending}>
          {labels.apply}
        </Button>
      </div>
      {error ? (
        <p id={errorId} role="alert" className="text-caption text-status-danger-text">
          {error}
        </p>
      ) : dropped ? (
        <p role="status" data-testid="coupon-dropped" className="text-caption text-fg-primary">
          {labels.dropped.replace("{code}", dropped)}
        </p>
      ) : null}
    </form>
  );
}
