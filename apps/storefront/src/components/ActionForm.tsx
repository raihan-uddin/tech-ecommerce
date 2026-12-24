"use client";

import type { ComponentProps } from "react";
import { keepTyped, notify, settle } from "../lib/safe-action.ts";

/**
 * A form whose server action answers with a new page and has no message of its own. When the
 * action fails the page stays and a toast says so (issue 1847).
 */
export function ActionForm({
  action,
  typed = false,
  ...props
}: Omit<ComponentProps<"form">, "action"> & {
  action: (form: FormData) => Promise<void>;
  /** The shopper types in this form: never reload it by itself. */
  typed?: boolean;
}) {
  return (
    <form
      {...props}
      action={
        typeof window === "undefined"
          ? action
          : (form: FormData) =>
              settle(
                () => action(form),
                () => notify("retry"),
                typed ? keepTyped : undefined,
              )
      }
    />
  );
}
