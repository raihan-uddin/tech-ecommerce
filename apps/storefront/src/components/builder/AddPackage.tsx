"use client";

import { Button } from "@technova/ui";
import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { addPackageToCart } from "../../lib/actions/builder.ts";
import type { PackageState } from "../../lib/actions/cart.ts";
import { newOnceId } from "../../lib/form-once.ts";
import { settleAdd } from "../../lib/safe-action.ts";
import { trackBuilderAddToCart } from "../analytics/builder-events.ts";
import { CartDrawer } from "../cart/CartDrawer.tsx";

/**
 * "Add package to cart": the server prices the package again (the browser's copy is never used)
 * and adds its lines; the cart drawer opens on the cart as it is. Needs the "builder" and "cart"
 * messages in a NextIntlClientProvider.
 */
export function AddPackage({
  source,
  disabled,
  label,
  block = true,
  className,
  totals,
}: {
  source: Parameters<typeof addPackageToCart>[0];
  disabled?: boolean;
  label?: string;
  block?: boolean;
  className?: string;
  /** The package priced on screen: when set, a successful add sends builder_add_to_cart. */
  totals?: { value: number; lines: number };
}) {
  const t = useTranslations("builder");
  const locale = useLocale() as "en" | "bn";
  const [pending, start] = useTransition();
  const [state, setState] = useState<PackageState>({ status: "idle" });
  return (
    <>
      <Button
        block={block}
        disabled={disabled}
        loading={pending}
        onClick={() =>
          start(async () => {
            const next = await settleAdd<PackageState>(() =>
              addPackageToCart(source, locale, newOnceId()),
            );
            setState(next);
            if (next.status === "added" && totals)
              trackBuilderAddToCart(totals.value, totals.lines);
          })
        }
        className={className}
      >
        {label ?? t("addPackage")}
      </Button>
      <p role="status" className="text-caption text-status-danger-text empty:hidden">
        {state.status === "error" ? (state.partial ? t("addPartial") : t("addError")) : ""}
      </p>
      <CartDrawer state={state} />
    </>
  );
}
