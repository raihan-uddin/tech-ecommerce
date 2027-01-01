"use client";

import { Skeleton, cx } from "@technova/ui";
import { IconCheck, IconInfo } from "@technova/ui/icons";
import Link from "next/link";
import { useEffect, useRef, type MouseEvent } from "react";
import { isProductId } from "../../lib/admin-api.ts";
import { PRODUCTS, SCREEN_STATES } from "../../lib/messages.ts";
import {
  priceCell,
  statusOf,
  stockCell,
  stockPillOf,
  type OverviewRow,
  type Status,
} from "../../lib/products-list.ts";
import { ResponsiveTable, type Column } from "../ui/index.ts";

// B · Modern pills (B11 150:2477): rounded, 12 px semibold, soft tint.
const PILL =
  "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-caption font-semibold";
const TONE = {
  success: "bg-status-success-soft text-status-success-text",
  warning: "bg-status-warning-soft text-status-warning-text",
  danger: "bg-status-danger-soft text-status-danger-text",
  neutral: "bg-surface-page text-fg-secondary",
} as const;
const STATUS_TONE: Record<Status, keyof typeof TONE> = {
  active: "success",
  draft: "neutral",
  other: "neutral",
};
const CONTENT_TONE = { unique: "success", distributor_copy: "warning", missing: "danger" } as const;

function Pill({
  tone,
  icon,
  children,
}: {
  tone: keyof typeof TONE;
  icon?: "check" | "info";
  children: string;
}) {
  return (
    <span className={cx(PILL, TONE[tone])}>
      {icon === "check" ? <IconCheck size={12} aria-hidden /> : null}
      {icon === "info" ? <IconInfo size={12} aria-hidden /> : null}
      {children}
    </span>
  );
}

// 24 px on touch screens (WCAG 2.5.8), the table's 18 px from lg.
const CHECK =
  "size-6 lg:size-4.5 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 accent-brand-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/** The header's box: every selectable row on this page; part of them shows as a dash. */
function SelectAll({
  state,
  onChange,
  disabled,
  id,
}: {
  state: "none" | "some" | "all";
  onChange: (on: boolean) => void;
  disabled?: boolean;
  id?: string;
}) {
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (box.current) box.current.indeterminate = state === "some";
  }, [state]);
  return (
    <input
      ref={box}
      type="checkbox"
      id={id}
      aria-label={id ? undefined : PRODUCTS.select.page}
      className={CHECK}
      disabled={disabled}
      checked={state === "all"}
      onChange={(e) => onChange(e.target.checked)}
    />
  );
}

export type Selection = {
  ids: ReadonlySet<string>;
  toggle: (id: string) => void;
  setPage: (on: boolean) => void;
  /** While the next list loads, or a change is being saved. */
  disabled?: boolean;
};

/**
 * A04's columns in B · Modern's table (B11 150:2292): sticky header under the top bar, photo and
 * name, pills for content and status; on phones a card per product. A row opens the product; its
 * name is the link, so keyboards reach it too. `selection` adds the check boxes (bulk bar).
 */
export function ProductsTable({
  rows,
  brandNames,
  showPrice,
  showStock,
  onOpen,
  activeId,
  selection,
}: {
  rows: OverviewRow[];
  brandNames: ReadonlyMap<string, string>;
  showPrice: boolean;
  showStock: boolean;
  onOpen: (id: string) => void;
  /** The row j and k are on. */
  activeId?: string | null;
  selection?: Selection;
}) {
  const C = PRODUCTS.columns;
  const selectable = rows.filter((r) => isProductId(r.id));
  const picked = selectable.filter((r) => selection?.ids.has(r.id)).length;
  const pageState = picked === 0 ? "none" : picked === selectable.length ? "all" : "some";

  const columns: Column<OverviewRow>[] = [
    ...(selection
      ? [
          {
            key: "select",
            header: (
              <SelectAll
                state={pageState}
                onChange={selection.setPage}
                disabled={selection.disabled}
              />
            ),
            phone: "lead" as const,
            cell: (row: OverviewRow) =>
              isProductId(row.id) ? (
                <input
                  type="checkbox"
                  aria-label={PRODUCTS.select.row(row.title)}
                  className={cx(CHECK, "max-lg:mt-3")}
                  checked={selection.ids.has(row.id)}
                  disabled={selection.disabled}
                  onChange={() => selection.toggle(row.id)}
                />
              ) : null,
          },
        ]
      : []),
    {
      key: "product",
      header: C.product,
      phone: "title",
      cell: (row) => (
        <div className="flex min-w-0 items-center gap-3 lg:min-w-56">
          <Photo src={row.thumbnail} />
          {/* Only an id in Medusa's shape becomes a link: anything else is not a product page. */}
          {isProductId(row.id) ? (
            <Link
              href={`/catalogue/products/${row.id}`}
              className="min-w-0 font-semibold text-fg-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              {row.title}
            </Link>
          ) : (
            <span className="min-w-0 font-semibold text-fg-primary">{row.title}</span>
          )}
        </div>
      ),
    },
    {
      key: "sku",
      header: C.sku,
      phone: "meta",
      cell: (row) => (
        <span className="whitespace-nowrap text-fg-secondary">
          {row.skus.length > 1 ? `${row.skus[0]} +${row.skus.length - 1}` : (row.skus[0] ?? "—")}
        </span>
      ),
    },
    {
      key: "brand",
      header: C.brand,
      wide: true,
      phone: "meta",
      cell: (row) => (
        <span className="text-fg-secondary">
          {(row.brand_id && brandNames.get(row.brand_id)) || "—"}
        </span>
      ),
    },
    ...(showPrice
      ? [
          {
            key: "price",
            header: C.price,
            phone: "aside" as const,
            cell: (row: OverviewRow) => {
              const price = priceCell(row);
              return (
                <span
                  className={cx(
                    "whitespace-nowrap tabular-nums",
                    price.tone === "normal" && "font-semibold",
                    price.tone === "muted" && "text-fg-secondary",
                    price.tone === "danger" && "font-semibold text-status-danger-text",
                  )}
                >
                  {price.text}
                </span>
              );
            },
          },
        ]
      : []),
    ...(showStock
      ? [
          {
            key: "stock",
            header: C.stock,
            cell: (row: OverviewRow) => {
              const pill = stockPillOf(row);
              return (
                <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
                  {pill ? (
                    <Pill tone={pill === "out" ? "danger" : "warning"}>{PRODUCTS.stock[pill]}</Pill>
                  ) : null}
                  <span className="text-fg-secondary tabular-nums">{stockCell(row)}</span>
                </span>
              );
            },
          },
        ]
      : []),
    {
      key: "content",
      header: C.content,
      phone: "tag",
      cell: (row) => (
        <Pill
          tone={CONTENT_TONE[row.content_status]}
          icon={row.content_status === "unique" ? "check" : "info"}
        >
          {PRODUCTS.content[row.content_status]}
        </Pill>
      ),
    },
    {
      key: "status",
      header: C.status,
      phone: "tag",
      cell: (row) => {
        const status = statusOf(row);
        return <Pill tone={STATUS_TONE[status]}>{PRODUCTS.status[status]}</Pill>;
      },
    },
  ];

  const onRowClick = (row: OverviewRow, e: MouseEvent<HTMLElement>) => {
    // Links and boxes handle their own click; a selection of text is not a click on the row.
    if ((e.target as HTMLElement).closest("a, input, button, label")) return;
    if (window.getSelection()?.toString()) return;
    if (isProductId(row.id)) onOpen(row.id);
  };

  return (
    <>
      {selection && selectable.length ? (
        // The cards have no header row: the page's box sits above them.
        <div className="flex items-center gap-3 lg:hidden">
          <SelectAll
            id="select-page-cards"
            state={pageState}
            onChange={selection.setPage}
            disabled={selection.disabled}
          />
          <label htmlFor="select-page-cards" className="text-body text-fg-primary">
            {PRODUCTS.select.page}
          </label>
        </div>
      ) : null}
      <ResponsiveTable
        caption={PRODUCTS.title}
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        // Seven columns need a laptop: tablets get the cards too.
        from="lg"
        onRowClick={onRowClick}
        rowClass={(r) =>
          cx(
            selection?.ids.has(r.id) && "bg-brand-primary-soft",
            r.id === activeId && "outline-2 -outline-offset-2 outline-brand-primary",
          )
        }
      />
    </>
  );
}

function Photo({ src }: { src: string | null }) {
  const box = "size-10 shrink-0 rounded-xl border border-line-default bg-surface-tile";
  if (!src || !/^(https:\/\/|\/)/.test(src)) {
    return <span role="img" aria-label={PRODUCTS.noPhoto} className={box} />;
  }
  // The shop's media host is not known at build time, so no next/image here.
  return <img src={src} alt="" loading="lazy" className={cx(box, "object-contain")} />;
}

/** Loading: the table's header and grey rows. */
export function SkeletonTable({
  showPrice,
  showStock,
}: {
  showPrice: boolean;
  showStock: boolean;
}) {
  const C = PRODUCTS.columns;
  const heads = [
    C.product,
    C.sku,
    C.brand,
    ...(showPrice ? [C.price] : []),
    ...(showStock ? [C.stock] : []),
    C.content,
    C.status,
  ];
  return (
    <div role="status">
      <span className="sr-only">{SCREEN_STATES.loading}</span>
      <table aria-hidden className="w-full border-separate border-spacing-0">
        <thead className="max-lg:hidden">
          <tr>
            {heads.map((h) => (
              <th
                key={h}
                className="border-b border-line-default px-3 py-2.5 text-left text-micro text-fg-muted uppercase"
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: 6 }, (_, i) => (
            <tr key={i}>
              {heads.map((h, j) => (
                <td
                  key={h}
                  className={cx("border-b border-line-default px-3 py-3", j > 1 && "max-lg:hidden")}
                >
                  <Skeleton className={j === 0 ? "h-10 w-48" : "h-4 w-20"} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
