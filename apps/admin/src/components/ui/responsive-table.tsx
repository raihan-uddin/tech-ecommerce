import { cx } from "@technova/ui";
import type { ReactNode } from "react";

export type Column<T> = {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  align?: "start" | "end";
  /**
   * On phones each row is a card: `title` is its first line, `lead` a thumbnail on its left,
   * `hide` leaves the column out, and the rest show as "Header: value" lines.
   */
  phone?: "title" | "lead" | "hide";
};

/**
 * A table from md up (header sticky under the top bar, hover rows) and a list of cards on phones (B11 Customers
 * 150:2292 style). Both are drawn; CSS shows one, so no layout waits for script.
 */
export function ResponsiveTable<T>({
  caption,
  columns,
  rows,
  rowKey,
  className,
}: {
  /** Names the table for screen readers (visually hidden). */
  caption: string;
  columns: readonly Column<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string;
  className?: string;
}) {
  const title = columns.find((c) => c.phone === "title");
  const lead = columns.find((c) => c.phone === "lead");
  const lines = columns.filter((c) => !c.phone);
  return (
    <div className={cx("min-w-0", className)}>
      <table className="hidden w-full border-separate border-spacing-0 md:table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                className={cx(
                  "sticky top-(--admin-bar) z-10 border-b border-line-default bg-surface-card px-3 py-2.5 text-micro text-fg-muted uppercase",
                  c.align === "end" ? "text-right" : "text-left",
                )}
              >
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)} className="transition-colors hover:bg-surface-tile">
              {columns.map((c) => (
                <td
                  key={c.key}
                  className={cx(
                    "border-b border-line-default px-3 py-2.5 text-body text-fg-primary",
                    c.align === "end" && "text-right tabular-nums",
                  )}
                >
                  {c.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <ul aria-label={caption} className="flex flex-col gap-2 md:hidden">
        {rows.map((row) => (
          <li key={rowKey(row)} className="flex gap-3 rounded-xl bg-surface-tile p-3">
            {lead ? <div className="shrink-0">{lead.cell(row)}</div> : null}
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              {title ? (
                <div className="text-body font-semibold text-fg-primary">{title.cell(row)}</div>
              ) : null}
              <dl className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-body-sm">
                {lines.map((c) => (
                  <div key={c.key} className="contents">
                    <dt className="text-fg-muted">{c.header}</dt>
                    <dd className="min-w-0 text-fg-primary">{c.cell(row)}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
