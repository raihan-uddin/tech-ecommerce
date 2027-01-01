import { cx } from "@technova/ui";
import type { MouseEvent, ReactNode } from "react";

export type Column<T> = {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  align?: "start" | "end";
  /**
   * On phones each row is a card: `title` is its first line, `aside` sits at that line's end
   * (e.g. the price), `lead` on the card's left, `meta` joins one muted line ("SKU · brand"),
   * `tag` a row of pills at the bottom, `hide` leaves the column out, and the rest show as
   * "Header: value" lines.
   */
  phone?: "title" | "aside" | "lead" | "meta" | "tag" | "hide";
  /** Only on wide screens (xl) in the table: a column a small laptop has no room for. */
  wide?: true;
};

// Static class names, so Tailwind sees them.
const FROM = {
  md: { table: "hidden md:table", cards: "md:hidden" },
  lg: { table: "hidden lg:table", cards: "lg:hidden" },
} as const;

/**
 * A table from md (or lg) up (header sticky under the top bar, hover rows) and a list of cards below
 * (B11 Customers 150:2292 style). Both are drawn; CSS shows one, so no layout waits for script.
 */
export function ResponsiveTable<T>({
  caption,
  columns,
  rows,
  rowKey,
  className,
  rowClass,
  onRowClick,
  from = "md",
}: {
  /** Names the table for screen readers (visually hidden). */
  caption: string;
  columns: readonly Column<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string;
  className?: string;
  /** Extra classes for a row and its phone card (e.g. the keyboard's current row). */
  rowClass?: (row: T) => string | undefined;
  /** A click anywhere on a row or card; the handler skips clicks meant for its controls. */
  onRowClick?: (row: T, e: MouseEvent<HTMLElement>) => void;
  /** Where the table takes over from the cards: md (default), or lg for a table with many columns. */
  from?: keyof typeof FROM;
}) {
  const title = columns.find((c) => c.phone === "title");
  const aside = columns.find((c) => c.phone === "aside");
  const leads = columns.filter((c) => c.phone === "lead");
  const metas = columns.filter((c) => c.phone === "meta");
  const tags = columns.filter((c) => c.phone === "tag");
  const lines = columns.filter((c) => !c.phone);
  return (
    <div className={cx("min-w-0", className)}>
      <table className={cx("w-full border-separate border-spacing-0", FROM[from].table)}>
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
                  c.wide && "hidden xl:table-cell",
                )}
              >
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={rowKey(row)}
              data-key={rowKey(row)}
              className={cx(
                "transition-colors hover:bg-surface-tile",
                onRowClick && "cursor-pointer",
                rowClass?.(row),
              )}
              onClick={onRowClick ? (e) => onRowClick(row, e) : undefined}
            >
              {columns.map((c) => (
                <td
                  key={c.key}
                  className={cx(
                    "border-b border-line-default px-3 py-2.5 text-body text-fg-primary",
                    c.align === "end" && "text-right tabular-nums",
                    c.wide && "hidden xl:table-cell",
                  )}
                >
                  {c.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <ul aria-label={caption} className={cx("flex flex-col gap-2", FROM[from].cards)}>
        {rows.map((row) => (
          <li
            key={rowKey(row)}
            data-key={rowKey(row)}
            className={cx(
              "flex gap-3 rounded-xl bg-surface-tile p-3",
              onRowClick && "cursor-pointer",
              rowClass?.(row),
            )}
            onClick={onRowClick ? (e) => onRowClick(row, e) : undefined}
          >
            {leads.length ? (
              <div className="flex shrink-0 items-start gap-2">
                {leads.map((c) => (
                  <div key={c.key}>{c.cell(row)}</div>
                ))}
              </div>
            ) : null}
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              {title || aside ? (
                <div className="flex items-start justify-between gap-3">
                  {title ? (
                    <div className="min-w-0 text-body font-semibold text-fg-primary">
                      {title.cell(row)}
                    </div>
                  ) : null}
                  {aside ? <div className="shrink-0 text-body">{aside.cell(row)}</div> : null}
                </div>
              ) : null}
              {metas.length ? (
                <p className="text-body-sm text-fg-muted">
                  {metas.map((c, i) => (
                    <span key={c.key}>
                      {i > 0 ? " · " : null}
                      {c.cell(row)}
                    </span>
                  ))}
                </p>
              ) : null}
              {lines.length ? (
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-body-sm">
                  {lines.map((c) => (
                    <div key={c.key} className="contents">
                      <dt className="text-fg-muted">{c.header}</dt>
                      <dd className="min-w-0 text-fg-primary">{c.cell(row)}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
              {tags.length ? (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {tags.map((c) => (
                    <div key={c.key}>{c.cell(row)}</div>
                  ))}
                </div>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
