"use client";

import { Button, Checkbox, Select, type SelectOption } from "@technova/ui";

export interface ListingControlsLabels {
  filters: string;
  availability: string;
  inStockOnly: string;
  sort: string;
  show: string;
  apply: string;
}

/**
 * Toolbar (T-02 198:2014; M03 27:15015) as one GET form to the app-owned listing path: it works
 * without JS (Apply button) and submits on change with JS. Changing anything goes back to page 1
 * (no page field). From lg up: availability, page size and sort in one row. Below lg only the
 * sort shows, next to the Filters button; availability is in the filter sheet (issue 762). The
 * fields hidden there are still submitted, so a sort change keeps them.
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
}) {
  return (
    <form
      method="get"
      action={action}
      aria-label={labels.filters}
      onChange={(e) => e.currentTarget.requestSubmit()}
      className="flex min-w-0 flex-1 items-end gap-5 lg:flex-none"
    >
      {hidden.map(([name, value], i) => (
        <input key={`${name}-${i}`} type="hidden" name={name} value={value} />
      ))}
      <fieldset className="flex min-h-11 items-center max-lg:hidden">
        <legend className="sr-only">{labels.availability}</legend>
        <Checkbox name="in_stock" value="1" defaultChecked={inStock} label={labels.inStockOnly} />
      </fieldset>
      <Select
        name="limit"
        label={labels.show}
        defaultValue={limit}
        options={limitOptions}
        className="w-24 max-lg:hidden"
      />
      <Select
        name="sort"
        label={labels.sort}
        defaultValue={sort}
        options={sortOptions}
        // Below lg the label is for screen readers only (the bar is one compact row).
        className="min-w-0 flex-1 max-lg:[&>label]:sr-only lg:w-52 lg:flex-none"
      />
      <noscript>
        <Button type="submit" variant="secondary">
          {labels.apply}
        </Button>
      </noscript>
    </form>
  );
}
