import { Table } from "@medusajs/ui";
import type { ComponentProps } from "react";
import { useLang, type Text } from "../lib/i18n";

/**
 * Medusa's table in its own box: on a phone a wide table scrolls inside it, never the page. Use it
 * in place of `<Table>`; the parts stay `Table.Row`, `Table.Cell` and so on. The box can be reached
 * and scrolled with the keyboard, and screen readers announce it by its `label`. `relative` keeps
 * an `sr-only` heading (positioned absolutely) inside the box.
 */
export function ScrollTable({ label, ...props }: ComponentProps<typeof Table> & { label: Text }) {
  const { t } = useLang();
  return (
    <div className="relative overflow-x-auto" role="region" aria-label={t(label)} tabIndex={0}>
      <Table {...props} />
    </div>
  );
}
