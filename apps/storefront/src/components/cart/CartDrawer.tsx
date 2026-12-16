"use client";

import { Button, buttonClasses, Drawer, formatPrice, useOptionalToast } from "@technova/ui";
import { IconCheck } from "@technova/ui/icons";
import { useLocale, useTranslations } from "next-intl";
import { usePathname } from "next/navigation";
import { startTransition, useEffect, useRef, useState } from "react";
import { Link } from "../../i18n/navigation.ts";
import {
  removeLine,
  updateLine,
  type AddedLineInfo,
  type AddToCartState,
} from "../../lib/actions/cart.ts";
import { publishCart } from "../../lib/cart-summary.ts";
import { addedItem, itemsParams } from "../../lib/analytics.ts";
import { track } from "../analytics/track.ts";
import { announceAdd, subscribeAdds, type AddedState } from "../../lib/cart-drawer-bus.ts";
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
  /** `failed`: the backend refused (e.g. the line was already removed in the drawer). */
  onUndone: (cart: CartView | undefined, failed: boolean) => void;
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
          if (res.cart) publishCart(res.cart);
          onUndone(res.cart, res.status === "error");
        });
      }}
      className="tap-target text-body font-semibold text-brand-highlight hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50"
    >
      {label}
    </button>
  );
}

/**
 * Cart drawer after an add (F-15 252:45155; #200, #763, #910, #901, #1028): 440 px wide, 72 px
 * header, optional 62 px free-delivery progress strip (252:45166) when `freeOver` is set, 24 px
 * padding, 72 px thumbnails, top-right trash, compact stepper, Checkout (accent) + View Cart
 * footer, and the dark bottom-left "Added to cart" toast with a real Undo.
 * Needs the "cart" messages in a NextIntlClientProvider.
 */
export function CartDrawer({ state }: { state: AddToCartState }) {
  // Each Add to Cart form only announces its add; the one drawer in the layout shows it, so several
  // adds never stack several drawers (owner's report, 5 Dec: Close and the stepper "did nothing"
  // because the drawer on top hid others, each with its own old copy of the cart).
  const lastAt = useRef(0);
  useEffect(() => {
    if (state.status !== "added" || state.at === lastAt.current) return;
    lastAt.current = state.at;
    announceAdd(state);
    // GA4 (issue 552): the line this add touched and how much it added. A bundle add (no single
    // line) is reported by BoughtTogether, which knows its products.
    const item = addedItem(state.cart, state.addedLine);
    if (item) track("add_to_cart", itemsParams([item]));
  }, [state]);
  return null;
}

/**
 * The site's only cart drawer, mounted once in the locale layout (inside the ToastProvider and a
 * NextIntlClientProvider with the "cart" messages). It shows the newest add: an answer that arrives
 * out of order (`at` older than the one shown) is ignored.
 */
export function CartDrawerHost({ freeOver = null }: { freeOver?: number | null }) {
  const t = useTranslations("cart");
  const locale = useLocale();
  const toast = useOptionalToast();
  const [open, setOpen] = useState(false);
  // The cart shown: from the add, then from each quantity change or removal in the drawer.
  const [cart, setCart] = useState<CartView | null>(null);
  const [edited, setEdited] = useState(false);
  const shownAt = useRef(0);
  const [added, setAdded] = useState<AddedState | null>(null);
  // One "Added to cart" toast at a time: a new add replaces the previous one.
  const dismissAdded = useRef<(() => void) | null>(null);
  useEffect(() => subscribeAdds(setAdded), []);
  // It lives in the layout, so it outlives a page: a link out of it (View Cart, a product)
  // closes it, as the per-page drawer did by unmounting.
  const pathname = usePathname();
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!added || added.at <= shownAt.current) return;
    shownAt.current = added.at;
    setCart(added.cart);
    publishCart(added.cart);
    setEdited(false);
    setOpen(true);
    dismissAdded.current?.();
    dismissAdded.current = null;
    if (toast && added.addedLine) {
      const line = added.addedLine;
      dismissAdded.current = toast({
        variant: "success",
        tone: "dark",
        message: t("addedToast", { title: line.title }),
        action: (dismiss) => (
          <UndoCartButton
            line={line}
            label={t("undo")}
            onUndone={(next, failed) => {
              if (next) {
                setCart(next);
                setEdited(true);
                if (!next.items.length) setOpen(false);
              }
              dismiss();
              // Never silent: a refused Undo says so (in the error style, review of #962).
              if (failed) toast({ variant: "error", message: t("error") });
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
      banner={
        cart.items.length ? (
          <FreeDeliveryStrip
            subtotal={cart.subtotal}
            freeOver={freeOver}
            labels={{
              remaining: (amount) => t("freeDeliveryRemaining", { amount }),
              unlocked: t("freeDeliveryUnlocked"),
              progressLabel: t("freeDeliveryProgress"),
            }}
          />
        ) : undefined
      }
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
          <ul className="flex flex-col divide-y divide-line-default">
            {cart.items.map((i) =>
              i.pkg ? (
                // A builder package's part (issue 594): changed or removed with the whole
                // package, on the cart page; no controls here.
                <li
                  key={i.id}
                  data-testid="drawer-line"
                  className="flex items-start gap-3 py-4 first:pt-0 last:pb-0"
                >
                  <CartThumb src={i.thumbnail} size={72} />
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="line-clamp-2 text-body font-medium text-fg-primary">
                      {i.pkg.role === "installation" ? t("packageInstallation") : i.title}
                    </span>
                    <span className="text-caption text-fg-secondary">{t("packagePart")}</span>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-caption text-fg-secondary tabular-nums">
                        {t("packageQty", { n: String(i.quantity) })}
                      </span>
                      <span className="text-body font-semibold tabular-nums text-fg-primary">
                        {formatPrice(i.total)}
                      </span>
                    </div>
                  </div>
                </li>
              ) : (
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
                        gaLine={i}
                        variant="icon"
                        onCart={onCart}
                        label={t("removeItem", { title: i.title })}
                        error={t("error")}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <CartLineControls
                        lineId={i.id}
                        gaLine={i}
                        quantity={i.quantity}
                        min={i.minQuantity}
                        step={i.quantityStep}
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
                          ...(i.perMetre ? { unit: t("metreUnit") } : {}),
                        }}
                      />
                      <span className="text-body font-semibold tabular-nums text-fg-primary">
                        {formatPrice(i.total)}
                      </span>
                    </div>
                  </div>
                </li>
              ),
            )}
          </ul>
        </div>
      ) : (
        <p className="text-body text-fg-secondary">{t("emptyTitle")}</p>
      )}
    </Drawer>
  );
}
