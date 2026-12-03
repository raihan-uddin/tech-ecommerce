"use client";

import { buttonClasses, Drawer, formatPrice } from "@technova/ui";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Link } from "../../i18n/navigation.ts";
import type { AddToCartState } from "../../lib/actions/cart.ts";
import { routes } from "../../lib/routes.ts";
import { CartThumb } from "./CartThumb.tsx";

/**
 * Cart drawer after an add (F-15 252:45155; #200): the cart's lines, subtotal, Checkout and View
 * cart. Opens on every successful add; quantities are changed on the cart page. Needs the "cart"
 * messages in a NextIntlClientProvider.
 */
export function CartDrawer({ state }: { state: AddToCartState }) {
  const t = useTranslations("cart");
  const [open, setOpen] = useState(false);
  const added = state.status === "added" ? state : null;
  // Each add is a new state object (`at`), so a second add of the same item reopens the drawer.
  useEffect(() => {
    if (added) setOpen(true);
  }, [added]);
  if (!added) return null;
  const { cart } = added;
  return (
    <Drawer
      open={open}
      onClose={() => setOpen(false)}
      title={t("drawerTitle", { n: cart.count })}
      closeLabel={t("close")}
      footer={
        <div className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-body text-fg-secondary">
              {t("subtotal", { count: cart.count, n: cart.count })}
            </span>
            <span className="text-h3 tabular-nums text-fg-primary">
              {formatPrice(cart.subtotal)}
            </span>
          </div>
          <p className="text-caption text-fg-muted">{t("drawerNote")}</p>
          <Link href={routes.checkout} className={buttonClasses({ size: "lg" })}>
            {t("checkoutShort")} · {formatPrice(cart.subtotal)}
          </Link>
          <Link href={routes.cart} className={buttonClasses({ variant: "secondary", size: "lg" })}>
            {t("viewCart")}
          </Link>
        </div>
      }
    >
      <ul className="flex flex-col gap-4">
        {cart.items.map((i) => (
          <li key={i.id} className="flex items-start gap-3">
            <CartThumb src={i.thumbnail} />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-body font-semibold text-fg-primary">{i.title}</span>
              {i.variantTitle ? (
                <span className="text-caption text-fg-muted">{i.variantTitle}</span>
              ) : null}
              <span className="flex items-baseline justify-between gap-3 text-body">
                <span className="text-fg-secondary">{t("qty", { n: i.quantity })}</span>
                <span className="font-semibold tabular-nums text-fg-primary">
                  {formatPrice(i.total)}
                </span>
              </span>
            </div>
          </li>
        ))}
      </ul>
    </Drawer>
  );
}
