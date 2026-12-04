"use client";

import { Button, buttonClasses, Drawer, formatPrice, useOptionalToast } from "@technova/ui";
import { IconCheck } from "@technova/ui/icons";
import { useLocale, useTranslations } from "next-intl";
import { startTransition, useEffect, useRef, useState } from "react";
import { Link } from "../../i18n/navigation.ts";
import {
  removeLine,
  updateLine,
  type AddedLineInfo,
  type AddToCartState,
} from "../../lib/actions/cart.ts";
import { publishCart } from "../../lib/cart-summary.ts";
import type { CartView } from "../../lib/cart-view.ts";
import { href } from "../../lib/catalog/categories.ts";
import { routes } from "../../lib/routes.ts";
import { CartLineControls, CartLineRemove } from "./CartLineControls.tsx";
import { CheckoutLink } from "./CartPending.tsx";
import { CartThumb } from "./CartThumb.tsx";
import { FreeDeliveryStrip } from "./FreeDeliveryStrip.tsx";

const titleLink =
  "text-body font-medium text-fg-primary hover:text-brand-primary-text focus-visible:outline-2 focus-visible:outline-focus-ring max-lg:flex max-lg:min-h-11 max-lg:items-center";

function UndoCartButton({
  line,
  label,
  onUndone,
}: {
  line: AddedLineInfo;
  label: string;
  onUndone: (cart?: CartView) => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        startTransition(async () => {
          const fd = new FormData();
          fd.set("line_id", line.lineId);
          if (line.previousQuantity > 0) fd.set("quantity", String(line.previousQuantity));
          const res =
            line.previousQuantity > 0
              ? await updateLine({ status: "idle" }, fd)
              : await removeLine({ status: "idle" }, fd);
          setBusy(false);
          if (res.cart) {
            publishCart(res.cart);
            onUndone(res.cart);
          } else {
            onUndone();
          }
        });
      }}
      className="tap-target text-body font-semibold text-brand-highlight hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50"
    >
      {label}
    </button>
  );
}

/**
 * Cart drawer after an add (F-15 252:45155; #200, #763, #910, #901): 440 px wide, 72 px header,
 * 24 px padding, settings-gated free-delivery progress strip, 72 px thumbnails, top-right trash,
 * compact stepper, Checkout (accent) + View Cart footer, and dark bottom-left toast with real Undo.
 * Needs the "cart" messages in a NextIntlClientProvider.
 */
export function CartDrawer({ state }: { state: AddToCartState }) {
  const t = useTranslations("cart");
  const locale = useLocale();
  const toast = useOptionalToast();
  const [open, setOpen] = useState(false);
  // The cart shown: from the add, then from each quantity change or removal in the drawer.
  const [cart, setCart] = useState<CartView | null>(null);
  const [freeOver, setFreeOver] = useState<number | null>(null);
  const [edited, setEdited] = useState(false);
  const lastAt = useRef(0);
  const added = state.status === "added" ? state : null;
  // Each add is a new state object (`at`), so a second add of the same item reopens the drawer.
  // Guard on `lastAt` so a router refresh (which re-creates `t`) never resets an edited cart.
  useEffect(() => {
    if (!added || added.at === lastAt.current) return;
    lastAt.current = added.at;
    setCart(added.cart);
    setFreeOver(added.freeOver ?? null);
    publishCart(added.cart);
    setEdited(false);
    setOpen(true);
    if (toast && added.addedLine) {
      const line = added.addedLine;
      toast({
        variant: "success",
        tone: "dark",
        message: t("addedToast", { title: line.title }),
        action: (dismiss) => (
          <UndoCartButton
            line={line}
            label={t("undo")}
            onUndone={(next) => {
              if (next) {
                setCart(next);
                setEdited(true);
                if (!next.items.length) setOpen(false);
              }
              dismiss();
            }}
          />
        ),
      });
    }
  }, [added, toast, t]);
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
              <CheckoutLink href={href(routes.checkout, locale)} variant="accent" size="lg" block>
                {t("checkoutShort")} · {formatPrice(cart.subtotal)}
              </CheckoutLink>
              <Link
                href={routes.cart}
                className={buttonClasses({ variant: "secondary", size: "lg", block: true })}
              >
                {t("viewCart")}
              </Link>
            </>
          ) : (
            <Button variant="ghost" onClick={close}>
              {t("continue")}
            </Button>
          )}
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
          <FreeDeliveryStrip
            subtotal={cart.subtotal}
            freeOver={freeOver}
            unlockedLabel={t("freeDeliveryUnlocked")}
            remainingLabel={t("freeDeliveryMore", { amount: "{amount}" })}
          />
          <ul className="flex flex-col divide-y divide-line-default">
            {cart.items.map((i) => (
              <li
                key={i.id}
                data-testid="drawer-line"
                className="flex items-start gap-3 py-4 first:pt-0 last:pb-0"
              >
                <CartThumb src={i.thumbnail} size={72} />
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      {i.handle ? (
                        <a href={href(`/${i.handle}`, locale)} className={titleLink}>
                          <span className="line-clamp-2">{i.title}</span>
                        </a>
                      ) : (
                        <span className="line-clamp-2 text-body font-medium text-fg-primary">
                          {i.title}
                        </span>
                      )}
                      {i.variantTitle ? (
                        <span className="text-caption text-fg-muted">{i.variantTitle}</span>
                      ) : null}
                    </div>
                    <CartLineRemove
                      lineId={i.id}
                      variant="icon"
                      onCart={onCart}
                      label={t("removeItem", { title: i.title })}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <CartLineControls
                      lineId={i.id}
                      quantity={i.quantity}
                      size="compact"
                      showRemove={false}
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
                    <span className="text-body font-semibold tabular-nums text-fg-primary">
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
