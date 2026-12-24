"use client";

import { cx, useOptionalToast } from "@technova/ui";
import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { Link } from "../i18n/navigation.ts";
import { routes } from "../lib/routes.ts";
import { ACTION_NOTICE, wasReloaded, type ActionNotice } from "../lib/safe-action.ts";
import { dropUnsent } from "../lib/unsent-checkout.ts";

/** A toast keeps its message on one line; these must be read whole on a phone. */
const Wrapped = ({ children }: { children: string }) => (
  <span className="whitespace-normal">{children}</span>
);

const LINK =
  "tap-target text-body font-semibold hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring";

/** Says why a page loaded again, and why a form did nothing (lib/safe-action.ts). */
export function ActionNotices() {
  const toast = useOptionalToast();
  const t = useTranslations("error");
  const tCart = useTranslations("cart");
  // This layout is not the checkout's: whatever the checkout kept for its own reload goes.
  useEffect(dropUnsent, []);
  useEffect(() => {
    if (!toast) return;
    if (wasReloaded())
      toast({ variant: "info", message: <Wrapped>{t("updated")}</Wrapped>, duration: 10_000 });
    const show = (e: Event) => {
      const kind = (e as CustomEvent<ActionNotice>).detail;
      const viewCart = (close: () => void) => (
        <Link href={routes.cart} onClick={close} className={cx(LINK, "text-brand-primary-text")}>
          {tCart("viewCart")}
        </Link>
      );
      const reload = (
        <button
          type="button"
          onClick={() => window.location.reload()}
          className={cx(LINK, "text-brand-primary-text")}
        >
          {t("reload")}
        </button>
      );
      if (kind === "added")
        toast({ variant: "success", message: tCart("added"), action: viewCart });
      else if (kind === "cartChanged")
        toast({
          variant: "info",
          message: <Wrapped>{t("cartChanged")}</Wrapped>,
          action: viewCart,
        });
      else if (kind === "retry")
        toast({ variant: "error", message: <Wrapped>{t("noAnswer")}</Wrapped> });
      else toast({ variant: "error", message: <Wrapped>{t(kind)}</Wrapped>, action: reload });
    };
    window.addEventListener(ACTION_NOTICE, show);
    return () => window.removeEventListener(ACTION_NOTICE, show);
  }, [toast, t, tCart]);
  return null;
}
