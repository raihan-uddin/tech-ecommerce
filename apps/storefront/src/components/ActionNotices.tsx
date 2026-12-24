"use client";

import { useOptionalToast } from "@technova/ui";
import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { ACTION_NOTICE, wasReloaded, type ActionNotice } from "../lib/safe-action.ts";

/** A toast keeps its message on one line; these must be read whole on a phone. */
const Wrapped = ({ children }: { children: string }) => (
  <span className="whitespace-normal">{children}</span>
);

/** Says why a page loaded again, and why a form did nothing (lib/safe-action.ts). */
export function ActionNotices() {
  const toast = useOptionalToast();
  const t = useTranslations("error");
  useEffect(() => {
    if (!toast) return;
    if (wasReloaded())
      toast({ variant: "info", message: <Wrapped>{t("updated")}</Wrapped>, duration: 10_000 });
    const show = (e: Event) => {
      const stale = (e as CustomEvent<ActionNotice>).detail === "stale";
      toast({
        variant: "error",
        message: <Wrapped>{t(stale ? "stale" : "noAnswer")}</Wrapped>,
        ...(stale
          ? {
              action: (
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="tap-target text-body font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
                >
                  {t("reload")}
                </button>
              ),
            }
          : {}),
      });
    };
    window.addEventListener(ACTION_NOTICE, show);
    return () => window.removeEventListener(ACTION_NOTICE, show);
  }, [toast, t]);
  return null;
}
