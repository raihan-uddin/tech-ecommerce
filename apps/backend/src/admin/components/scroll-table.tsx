import { Table } from "@medusajs/ui";
import type { ComponentProps } from "react";

/**
 * Medusa's table in its own box: on a phone a wide table scrolls inside it, never the page. Use it
 * in place of `<Table>`; the parts stay `Table.Row`, `Table.Cell` and so on.
 */
export function ScrollTable(props: ComponentProps<typeof Table>) {
  return (
    <div className="overflow-x-auto">
      <Table {...props} />
    </div>
  );
}
