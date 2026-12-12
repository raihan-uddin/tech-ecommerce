import { cx, formatPrice } from "@technova/ui";
import { quantityRange, type BulkTable } from "../../lib/catalog/quantity-prices.ts";

/**
 * Bulk & project pricing (T-03 198:3602; issue 905): the unit price by quantity, one row per
 * variant. The numbers are what the cart charges (Medusa's quantity prices). Card padding 24,
 * a 24/32 title with a note on its right, a grey header row (radius 6) and rows 42 high. On a
 * narrow screen the table scrolls sideways inside the card.
 */
export function BulkPricing({
  table,
  rowLabel,
  labels,
  className,
}: {
  table: BulkTable;
  rowLabel: (variantId: string) => string;
  labels: { title: string; note: string; quantity: string };
  className?: string;
}) {
  const cell = "px-3.5 py-2.75 text-left md:px-4";
  return (
    <div
      data-testid="bulk-pricing"
      className={cx(
        "rounded-card-phone border border-line-default bg-surface-card p-3.5 md:rounded-card md:p-6",
        className,
      )}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 pb-3 md:pb-4">
        <h2 className="text-h3 text-fg-primary md:text-h2">{labels.title}</h2>
        <p className="text-body text-fg-secondary">{labels.note}</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-body text-fg-primary md:table-fixed">
          <caption className="sr-only">{labels.title}</caption>
          <thead>
            <tr className="bg-surface-page text-caption text-fg-secondary *:font-semibold">
              <th scope="col" className={cx(cell, "rounded-l-sm")}>
                {labels.quantity}
              </th>
              {table.columns.map((c, i) => (
                <th
                  key={c.from}
                  scope="col"
                  className={cx(
                    cell,
                    "whitespace-nowrap",
                    i === table.columns.length - 1 && "rounded-r-sm",
                  )}
                >
                  {quantityRange(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row) => (
              <tr key={row.variantId}>
                <th scope="row" className={cx(cell, "font-medium")}>
                  {rowLabel(row.variantId)}
                </th>
                {row.amounts.map((amount, i) => (
                  <td key={i} className={cx(cell, "whitespace-nowrap")}>
                    {amount === null ? "—" : formatPrice(amount)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
