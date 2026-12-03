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
 * Toolbar + availability filter (T-02 198:2014 / 198:1945) as one GET form to the app-owned
 * category path: it works without JS (Apply button) and submits on change with JS. Changing
 * anything goes back to page 1 (no page field). The full facet sidebar arrives with
 * Meilisearch (issue 161).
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
      className="grid grid-cols-3 items-end gap-x-3 gap-y-3 md:flex md:gap-x-5"
    >
      {hidden.map(([name, value], i) => (
        <input key={`${name}-${i}`} type="hidden" name={name} value={value} />
      ))}
      <fieldset className="col-span-3 flex items-center md:mr-auto">
        <legend className="sr-only">{labels.availability}</legend>
        <Checkbox name="in_stock" value="1" defaultChecked={inStock} label={labels.inStockOnly} />
      </fieldset>
      <Select
        name="limit"
        label={labels.show}
        defaultValue={limit}
        options={limitOptions}
        className="md:w-24"
      />
      <Select
        name="sort"
        label={labels.sort}
        defaultValue={sort}
        options={sortOptions}
        className="col-span-2 md:w-52"
      />
      <noscript>
        <Button type="submit" variant="secondary">
          {labels.apply}
        </Button>
      </noscript>
    </form>
  );
}
