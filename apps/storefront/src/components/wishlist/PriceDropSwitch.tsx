"use client";

import { Toggle, useOptionalToast } from "@technova/ui";
import { useState } from "react";
import { setWishlistPriceAlert } from "../../lib/actions/wishlist.ts";

/**
 * The wishlist item's "Alert me if the price drops" switch (issue 196): on = one email when the
 * price goes below what it is now (the price alert of issue 905, to the account's email). The
 * server renders the saved state; a refused change turns the switch back and says why.
 */
export function PriceDropSwitch({
  variantId,
  initial,
  locale,
  labels,
}: {
  variantId: string;
  initial: boolean;
  locale: string;
  /** label: the switch's text; email: no email on the account; error: anything else. */
  labels: { label: string; email: string; error: string };
}) {
  const [on, setOn] = useState(initial);
  const [busy, setBusy] = useState(false);
  const toast = useOptionalToast();

  async function change(next: boolean) {
    setBusy(true);
    setOn(next);
    const res = await setWishlistPriceAlert(variantId, next, locale).catch(
      () => ({ error: "failed" }) as const,
    );
    setBusy(false);
    if ("error" in res) {
      setOn(!next);
      toast?.({ variant: "error", message: res.error === "email" ? labels.email : labels.error });
    }
  }

  return (
    <Toggle
      label={labels.label}
      checked={on}
      disabled={busy}
      onChange={(e) => void change(e.currentTarget.checked)}
      data-testid="price-drop-switch"
      className="text-caption"
    />
  );
}
