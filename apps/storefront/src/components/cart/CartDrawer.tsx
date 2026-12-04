"use client";

import { Button, buttonClasses, Drawer, formatPrice } from "@technova/ui";
import { IconCheck } from "@technova/ui/icons";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Link } from "../../i18n/navigation.ts";
import type { AddToCartState } from "../../lib/actions/cart.ts";
import { publishCart } from "../../lib/cart-summary.ts";
import type { CartView } from "../../lib/cart-view.ts";
import { href } from "../../lib/catalog/categories.ts";
import { routes } from "../../lib/routes.ts";
import { CartLineControls } from "./CartLineControls.tsx";
import { CheckoutLink } from "./CartPending.tsx";
import { CartThumb } from "./CartThumb.tsx";

const titleLink =
  "text-body font-medium text-fg-primary hover:text-brand-primary-text focus-visible:outline-2 focus-visible:outline-focus-ring max-lg:flex max-lg:min-h-11 max-lg:items-center";

/**
 * Cart drawer after an add (F-15 252:45155; #200, issue 763): an "Added" line, the cart's lines
 * with a quantity stepper, Remove and a link to the product, the subtotal, Checkout, View cart
 * and Continue shopping. Opens on every successful add. The lines are the cart page's controls,
 * so Checkout waits while a change is saving (#758). Needs the "cart" messages in a
 * NextIntlClientProvider.
 */
export function CartDrawer({ state }: { state: AddToCartState }) {
  const t = useTranslations("cart");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  // The cart shown: from the add, then from each quantity change or removal in the drawer.
  const [cart, setCart] = useState<CartView | null>(null);
  const [edited, setEdited] = useState(false);
  const added = state.status === "added" ? state : null;
  // Each add is a new state object (`at`), so a second add of the same item reopens the drawer.
  useEffect(() => {
    if (!added) return;
    setCart(added.cart);
    publishCart(added.cart);
    setEdited(false);
    setOpen(true);
  }, [added]);
  const [onCart] = useState(() => (next: CartView) => {
    setCart(next);
    setEdited(true);
  });
  if (!cart) return null;
  const close = () => setOpen(false);
  return (
    <Drawer
      open={open}
      onClose={close}
      title={t("drawerTitle", { n: cart.count })}
      closeLabel={t("close")}
      footer={
        <div className="flex flex-col gap-3">
          {cart.items.length ? (
            <>
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-body text-fg-secondary">
                  {t("subtotal", { count: cart.count, n: cart.count })}
                </span>
                <span className="text-h3 tabular-nums text-fg-primary">
                  {formatPrice(cart.subtotal)}
                </span>
              </div>
              <p className="text-caption text-fg-muted">{t("drawerNote")}</p>
              <CheckoutLink href={href(routes.checkout, locale)} size="lg">
                {t("checkoutShort")} · {formatPrice(cart.subtotal)}
              </CheckoutLink>
              <Link
                href={routes.cart}
                className={buttonClasses({ variant: "secondary", size: "lg" })}
              >
                {t("viewCart")}
              </Link>
            </>
          ) : null}
          <Button variant="ghost" onClick={close}>
            {t("continue")}
          </Button>
        </div>
      }
    >
      {cart.items.length ? (
        <div className="flex flex-col gap-4">
          <p
            role="status"
            className="text-body font-semibold text-status-success-text empty:hidden"
          >
            {edited ? null : (
              <span className="flex items-center gap-1.5">
                <IconCheck size={18} />
                {t("added")}
              </span>
            )}
          </p>
          <ul className="flex flex-col gap-4">
            {cart.items.map((i) => (
              <li key={i.id} data-testid="drawer-line" className="flex items-start gap-3">
                <CartThumb src={i.thumbnail} />
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  {i.handle ? (
                    <a href={href(`/${i.handle}`, locale)} className={titleLink}>
                      {i.title}
                    </a>
                  ) : (
                    <span className="text-body font-medium text-fg-primary">{i.title}</span>
                  )}
                  {i.variantTitle ? (
                    <span className="text-caption text-fg-muted">{i.variantTitle}</span>
                  ) : null}
                  <div className="flex items-start justify-between gap-3">
                    <CartLineControls
                      lineId={i.id}
                      quantity={i.quantity}
                      onCart={onCart}
                      labels={{
                        quantity: t("quantityOf", { title: i.title }),
                        decrease: t("decrease"),
                        increase: t("increase"),
                        remove: t("removeItem", { title: i.title }),
                        error: t("error"),
                        stock: t("stock"),
                      }}
                    />
                    <span className="flex min-h-10 items-center text-body font-semibold tabular-nums text-brand-accent-text">
                      {formatPrice(i.total)}
                    </span>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-body text-fg-secondary">{t("emptyTitle")}</p>
      )}
    </Drawer>
  );
}
