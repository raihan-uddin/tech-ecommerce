"use client";

import { Button, ButtonLink } from "@technova/ui";
import { useTransition } from "react";
import { leavePaidCart } from "../../lib/actions/checkout.ts";
import { settle } from "../../lib/safe-action.ts";
import { FocusedAlert } from "../FocusedAlert.tsx";

/**
 * On the cart page while the shop checks money that came for the cart (issue 2267): why nothing in
 * it can be changed, and the ways on. It takes focus: the button that was pressed is disabled now.
 */
export function HeldCart({
  text,
  check,
  startNew,
  cart,
}: {
  text: string;
  /** To the payment's own page, which asks again. */
  check: { href: string; label: string };
  startNew: string;
  /** The cart page's address. */
  cart: string;
}) {
  const [leaving, startTransition] = useTransition();
  return (
    <div className="flex flex-col gap-3">
      <FocusedAlert variant="warning">{text}</FocusedAlert>
      <div className="flex flex-col gap-3 md:flex-row md:flex-wrap">
        <ButtonLink href={check.href} variant="secondary">
          {check.label}
        </ButtonLink>
        <Button
          variant="secondary"
          loading={leaving}
          onClick={() =>
            startTransition(async () => {
              await settle(leavePaidCart, () => undefined);
              window.location.assign(cart);
            })
          }
        >
          {startNew}
        </Button>
      </div>
    </div>
  );
}
