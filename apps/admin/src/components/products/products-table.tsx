"use client";

import { Skeleton, cx } from "@technova/ui";
import Link from "next/link";
import type { MouseEvent } from "react";
import { isProductId } from "../../lib/admin-api.ts";
import { PRODUCTS, SCREEN_STATES } from "../../lib/messages.ts";
import {
  priceCell,
  statusOf,
  stockCell,
  type OverviewRow,
  type Status,
} from "../../lib/products-list.ts";

const CARD =
  "overflow-x-auto rounded-tile border border-line-default bg-surface-card p-4 shadow-card";
const TH = "whitespace-nowrap px-3 py-2.5 text-left text-body-sm font-medium text-fg-secondary";
const TD = "px-3 py-3 align-middle text-body text-fg-primary";

const PILL =
  "inline-flex items-center whitespace-nowrap rounded-badge px-2 py-0.5 text-caption font-semibold";
const TONE = {
  success: "bg-status-success-soft text-status-success-text",
  warning: "bg-status-warning-soft text-status-warning-text",
  danger: "bg-status-danger-soft text-status-danger-text",
  neutral: "bg-surface-page text-fg-secondary",
} as const;
const STATUS_TONE: Record<Status, keyof typeof TONE> = {
  active: "success",
  draft: "neutral",
  low: "warning",
  out: "danger",
  other: "neutral",
};
const CONTENT_TONE = { unique: "success", distributor_copy: "warning", missing: "danger" } as const;

function Pill({ tone, children }: { tone: keyof typeof TONE; children: string }) {
  return <span className={cx(PILL, TONE[tone])}>{children}</span>;
}

function Head({ showPrice, showStock }: { showPrice: boolean; showStock: boolean }) {
  const C = PRODUCTS.columns;
  return (
    <thead className="bg-surface-page">
      <tr>
        <th scope="col" className={cx(TH, "rounded-l-md")}>
          {C.product}
        </th>
        <th scope="col" className={TH}>
          {C.sku}
        </th>
        <th scope="col" className={TH}>
          {C.brand}
        </th>
        {showPrice ? (
          <th scope="col" className={TH}>
            {C.price}
          </th>
        ) : null}
        {showStock ? (
          <th scope="col" className={TH}>
            {C.stock}
          </th>
        ) : null}
        <th scope="col" className={TH}>
          {C.content}
        </th>
        <th scope="col" className={cx(TH, "rounded-r-md")}>
          {C.status}
        </th>
      </tr>
    </thead>
  );
}

/** A04's table. A row opens the product; its name is the link, so keyboards reach it too. */
export function ProductsTable({
  rows,
  brandNames,
  showPrice,
  showStock,
  onOpen,
}: {
  rows: OverviewRow[];
  brandNames: ReadonlyMap<string, string>;
  showPrice: boolean;
  showStock: boolean;
  onOpen: (id: string) => void;
}) {
  const open = (e: MouseEvent<HTMLTableRowElement>, id: string) => {
    // The link handles its own click; a selection of text is not a click on the row.
    if ((e.target as HTMLElement).closest("a")) return;
    if (window.getSelection()?.toString()) return;
    onOpen(id);
  };
  return (
    <div className={CARD}>
      <table className="w-full min-w-3xl border-separate border-spacing-0">
        <Head showPrice={showPrice} showStock={showStock} />
        <tbody>
          {rows.map((row) => {
            const price = priceCell(row);
            const status = statusOf(row);
            const skus =
              row.skus.length > 1 ? `${row.skus[0]} +${row.skus.length - 1}` : (row.skus[0] ?? "—");
            // Only an id in Medusa's shape becomes a link: anything else is not a product page.
            const linked = isProductId(row.id);
            return (
              <tr
                key={row.id}
                className={cx(
                  "border-b border-line-default [&>td]:border-b [&>td]:border-line-default",
                  linked && "cursor-pointer hover:bg-surface-page",
                )}
                onClick={linked ? (e) => open(e, row.id) : undefined}
              >
                <td className={TD}>
                  <div className="flex min-w-56 items-center gap-3">
                    <Photo src={row.thumbnail} />
                    {linked ? (
                      <Link
                        href={`/catalogue/products/${row.id}`}
                        className="font-semibold text-fg-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                      >
                        {row.title}
                      </Link>
                    ) : (
                      <span className="font-semibold text-fg-primary">{row.title}</span>
                    )}
                  </div>
                </td>
                <td className={cx(TD, "whitespace-nowrap text-fg-secondary")}>{skus}</td>
                <td className={cx(TD, "text-fg-secondary")}>
                  {(row.brand_id && brandNames.get(row.brand_id)) || "—"}
                </td>
                {showPrice ? (
                  <td
                    className={cx(
                      TD,
                      "whitespace-nowrap tabular-nums",
                      price.tone === "muted" && "text-fg-secondary",
                      price.tone === "danger" && "font-semibold text-status-danger-text",
                    )}
                  >
                    {price.text}
                  </td>
                ) : null}
                {showStock ? <td className={cx(TD, "tabular-nums")}>{stockCell(row)}</td> : null}
                <td className={TD}>
                  <Pill tone={CONTENT_TONE[row.content_status]}>
                    {PRODUCTS.content[row.content_status]}
                  </Pill>
                </td>
                <td className={TD}>
                  <Pill tone={STATUS_TONE[status]}>{PRODUCTS.status[status]}</Pill>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Photo({ src }: { src: string | null }) {
  const box = "size-10 shrink-0 rounded-md border border-line-default bg-surface-page";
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
  const cells = 5 + (showPrice ? 1 : 0) + (showStock ? 1 : 0);
  return (
    <div role="status" className={CARD}>
      <span className="sr-only">{SCREEN_STATES.loading}</span>
      <table aria-hidden className="w-full min-w-3xl border-separate border-spacing-0">
        <Head showPrice={showPrice} showStock={showStock} />
        <tbody>
          {Array.from({ length: 6 }, (_, i) => (
            <tr key={i}>
              {Array.from({ length: cells }, (_, j) => (
                <td key={j} className={TD}>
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
