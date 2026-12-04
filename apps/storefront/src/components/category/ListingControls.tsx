"use client";

import { Button, Checkbox, Select, type SelectOption } from "@technova/ui";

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
}) {
  return (
    <form
      method="get"
      action={action}
      onChange={(e) => e.currentTarget.requestSubmit()}
      className="flex min-w-0 flex-1 items-end gap-5 lg:flex-none"
    >
      {hidden.map(([name, value], i) => (
        <input key={`${name}-${i}`} type="hidden" name={name} value={value} />
      ))}
      {availabilityField ? (
        <fieldset className="flex min-h-11 items-center max-lg:hidden">
          <legend className="sr-only">{labels.availability}</legend>
          <Checkbox name="in_stock" value="1" defaultChecked={inStock} label={labels.inStockOnly} />
        </fieldset>
      ) : inStock ? (
        <input type="hidden" name="in_stock" value="1" />
      ) : null}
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
