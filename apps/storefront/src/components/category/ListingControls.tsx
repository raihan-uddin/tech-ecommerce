"use client";

import { Button, Checkbox, cx, Select, type SelectOption } from "@technova/ui";
import { IconGrid, IconList } from "@technova/ui/icons";

export interface ListingControlsLabels {
  availability: string;
  inStockOnly: string;
  sort: string;
  show: string;
  apply: string;
}

/**
 * Toolbar (T-02 198:2014; M03 27:15015) as one GET form to the app-owned listing path: it works
 * without JS (Apply button) and submits on change with JS. Changing anything goes back to page 1
 * (no page field). From lg up: page size and sort in one row. Below lg only the sort shows,
 * next to the Filters button. Availability is in the filter sidebar and sheet (T-02 198:1945);
 * it is kept here as a hidden field, or shown as a checkbox on a page without a sidebar
 * (`availabilityField`). The fields hidden below lg are still submitted.
 */
export function ListingControls({
  action,
  sort,
  limit,
  inStock,
  sortOptions,
  limitOptions,
  labels,
  hidden = [],
  availabilityField = false,
  view,
}: {
  action: string;
  sort: string;
  limit: string;
  inStock: boolean;
  sortOptions: readonly SelectOption[];
  limitOptions: readonly SelectOption[];
  labels: ListingControlsLabels;
  /** Extra GET fields kept on change, e.g. the search query `q`. */
  hidden?: readonly (readonly [string, string])[];
  /** The "In stock only" checkbox from lg up, for a listing without a filter sidebar. */
  availabilityField?: boolean;
  /**
   * The grid / list toggle (198:2026), from lg up: two links to this listing in each view, the
   * current one marked. Left out on listings with one layout.
   */
  view?: {
    current: "grid" | "list";
    gridHref: string;
    listHref: string;
    label: string;
    grid: string;
    list: string;
  };
}) {
  return (
    <form
      method="get"
      action={action}
      onChange={(e) => e.currentTarget.requestSubmit()}
      className="flex min-w-0 flex-1 items-center gap-3 lg:flex-none"
    >
      {hidden.map(([name, value], i) => (
        <input key={`${name}-${i}`} type="hidden" name={name} value={value} />
      ))}
      {availabilityField ? (
        <fieldset className="flex items-center max-lg:hidden">
          <legend className="sr-only">{labels.availability}</legend>
          <Checkbox name="in_stock" value="1" defaultChecked={inStock} label={labels.inStockOnly} />
        </fieldset>
      ) : inStock ? (
        <input type="hidden" name="in_stock" value="1" />
      ) : null}
      <Select
        name="limit"
        label={`${labels.show}:`}
        variant="inline"
        defaultValue={limit}
        options={limitOptions}
        className="max-lg:hidden"
      />
      <Select
        name="sort"
        label={`${labels.sort}:`}
        variant="inline"
        defaultValue={sort}
        options={sortOptions}
        // Below lg the label is for screen readers only (the bar is one compact row).
        className="min-w-0 flex-1 max-lg:[&>div]:w-full max-lg:[&>label]:sr-only lg:flex-none"
      />
      {view?.current === "list" ? <input type="hidden" name="view" value="list" /> : null}
      {view ? (
        <div
          role="group"
          aria-label={view.label}
          className="flex shrink-0 overflow-hidden rounded-sm border border-line-strong max-lg:hidden"
        >
          {(
            [
              ["grid", view.gridHref, view.grid, IconGrid],
              ["list", view.listHref, view.list, IconList],
            ] as const
          ).map(([key, href, label, Icon]) => (
            <a
              key={key}
              href={href}
              aria-label={label}
              aria-current={view.current === key ? "true" : undefined}
              className={cx(
                "flex size-8 items-center justify-center focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring",
                view.current === key
                  ? "bg-brand-primary text-brand-on-primary"
                  : "bg-surface-card text-fg-secondary hover:text-brand-primary-text",
              )}
            >
              <Icon size={16} />
            </a>
          ))}
        </div>
      ) : null}
      <noscript>
        <Button type="submit" variant="secondary">
          {labels.apply}
        </Button>
      </noscript>
    </form>
  );
}
