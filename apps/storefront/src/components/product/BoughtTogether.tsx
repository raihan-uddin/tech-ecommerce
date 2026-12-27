"use client";

import { Button, Checkbox, cx, formatPrice, StockBadge } from "@technova/ui";
import { useLocale } from "next-intl";
import Image from "next/image";
import { useActionState, useEffect, useId, useRef, useState } from "react";
import { addBundleToCart, type BundleState } from "../../lib/actions/cart.ts";
import { safeAdd } from "../../lib/safe-action.ts";
import { bundleTotal, type BundleItem } from "../../lib/catalog/bought-together.ts";
import { CartDrawer } from "../cart/CartDrawer.tsx";
import { itemFromLine, itemsParams } from "../../lib/analytics.ts";
import { track } from "../analytics/track.ts";
import { NoPhoto } from "./NoPhoto.tsx";

export interface BoughtTogetherLabels {
  title: string;
  total: string;
  /** "Add all {count} to cart", already filled per count (index = count). */
  addAll: readonly string[];
  perMetre: string;
  outOfStock: string;
  added: string;
  /** "{count} items could not be added", per count. */
  skipped: readonly string[];
  error: string;
}

/**
 * Frequently Bought Together (T-03 198:3820, issue 907): the staff's picks with a box each (all
 * ticked), the bundle total with this product included, and one button that adds this product
 * and every ticked row, one of each. Rows come from `bundleItems`. A pick that is out of stock
 * (issue 175) is shown unticked and disabled with "Out of stock" beside it: it cannot be ticked,
 * so it is never in the total, the count or the cart.
 */
export function BoughtTogether({
  own,
  items,
  labels,
  className,
}: {
  /** This product's variant and price: always part of the bundle. */
  own: { variantId: string; price: number };
  items: readonly BundleItem[];
  labels: BoughtTogetherLabels;
  className?: string;
}) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(
    () => new Set(items.filter((i) => !i.outOfStock).map((i) => i.id)),
  );
  const outId = useId();
  const locale = useLocale();
  const [state, action, pending] = useActionState<BundleState, FormData>(safeAdd(addBundleToCart), {
    status: "idle",
  });
  const chosen = items.filter((i) => ticked.has(i.id));
  // GA4 add_to_cart (issue 552): the variants this submit sent, one of each. Only when the backend
  // took them all: with a skipped line it is unknown which one, so nothing is reported.
  const sent = useRef<readonly string[]>([]);
  useEffect(() => {
    if (state.status !== "added" || state.skipped) return;
    const lines = state.cart.items.filter((l) => sent.current.includes(l.variantId));
    if (lines.length) track("add_to_cart", itemsParams(lines.map((l) => itemFromLine(l, 1))));
  }, [state]);
  const count = chosen.length + 1;
  const toggle = (id: string) =>
    setTicked((t) => {
      const next = new Set(t);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <section
      aria-labelledby="bought-together-title"
      data-testid="bought-together"
      className={cx(
        "flex flex-col gap-3 rounded-card-phone border border-line-default bg-surface-card p-4.5 md:rounded-card",
        className,
      )}
    >
      <h2 id="bought-together-title" className="text-h3 text-fg-primary">
        {labels.title}
      </h2>
      <ul className="flex flex-col gap-3">
        {items.map((item) => (
          <li key={item.id} className="flex items-center gap-2.5">
            <Checkbox
              checked={ticked.has(item.id)}
              onChange={() => toggle(item.id)}
              {...(item.outOfStock
                ? { disabled: true, "aria-describedby": `${outId}-${item.id}` }
                : {})}
              className="flex min-w-0 flex-1"
              label={
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className="size-10 shrink-0 overflow-hidden rounded-md border border-line-default bg-surface-card">
                    {item.image ? (
                      <Image
                        src={item.image}
                        alt=""
                        width={80}
                        height={80}
                        sizes="40px"
                        unoptimized={item.image.endsWith(".svg")}
                        className="size-full object-contain"
                      />
                    ) : (
                      <NoPhoto iconSize={16} />
                    )}
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span lang="en" className="text-caption font-semibold text-fg-primary">
                      {item.title}
                    </span>
                    <span className="text-body font-semibold text-brand-accent-text tabular-nums">
                      {formatPrice(item.price)}
                      {item.perMetre ? (
                        <span className="text-caption font-normal text-fg-secondary">
                          {" "}
                          {labels.perMetre}
                        </span>
                      ) : null}
                    </span>
                  </span>
                </span>
              }
            />
            {item.outOfStock ? (
              // Outside the dimmed label, so the words keep their contrast.
              <StockBadge state="out_of_stock" className="shrink-0">
                <span id={`${outId}-${item.id}`}>{labels.outOfStock}</span>
              </StockBadge>
            ) : null}
          </li>
        ))}
      </ul>
      <p className="flex items-baseline justify-between gap-3">
        <span className="text-body font-medium text-fg-secondary">{labels.total}</span>
        <span
          data-testid="bundle-total"
          aria-live="polite"
          className="text-h3 font-bold text-fg-primary tabular-nums"
        >
          {formatPrice(bundleTotal(own.price, chosen))}
        </span>
      </p>
      <form
        action={action}
        data-once=""
        onSubmit={() => (sent.current = [own.variantId, ...chosen.map((i) => i.variantId)])}
      >
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="variant_id" value={own.variantId} />
        {chosen.map((i) => (
          <input key={i.id} type="hidden" name="variant_id" value={i.variantId} />
        ))}
        <Button type="submit" className="w-full" loading={pending}>
          {labels.addAll[count] ?? labels.addAll.at(-1)}
        </Button>
      </form>
      <p role="status" className="text-caption text-fg-secondary empty:hidden">
        {state.status === "added"
          ? state.skipped
            ? labels.skipped[state.skipped]
            : labels.added
          : state.status === "error"
            ? labels.error
            : ""}
      </p>
      <CartDrawer state={state} />
    </section>
  );
}
