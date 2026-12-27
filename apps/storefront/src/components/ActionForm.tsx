"use client";

import type { ComponentProps } from "react";
import { withOnce } from "../lib/form-once.ts";
import { keepTyped, notify, settle } from "../lib/safe-action.ts";

/**
 * A form whose server action answers with a new page and has no message of its own. When the
 * action fails the page stays and a toast says so (issue 1847).
 */
export function ActionForm({
  action,
  typed = false,
  adds = false,
  ...props
}: Omit<ComponentProps<"form">, "action"> & {
  action: (form: FormData) => Promise<void>;
  /** The shopper types in this form: never reload it by itself. */
  typed?: boolean;
  /** Fills the cart: the same press that arrives twice adds once (issue 2083). */
  adds?: boolean;
}) {
  return (
    <form
      {...props}
      {...(adds ? { "data-once": "" } : {})}
      action={
        typeof window === "undefined"
          ? action
          : (form: FormData) =>
              settle(
                () => action(adds ? withOnce(form) : form),
                () => notify("retry"),
                typed ? keepTyped : undefined,
              )
      }
    />
  );
}
