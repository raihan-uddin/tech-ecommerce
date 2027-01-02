"use client";

import { Button, Checkbox, cx, Select, type SelectOption } from "@technova/ui";
import { IconGrid, IconList } from "@technova/ui/icons";
import { answered } from "../../lib/early-tap.ts";
import { useListingFields, useListingSubmit } from "../listing/useListingNav.ts";

export interface ListingControlsLabels {
  availability: string;
  inStockOnly: string;
  sort: string;
  show: string;
  apply: string;
}

/**
 * Toolbar (T-02 198:2014; M03 27:15015) as one GET form to the app-owned listing path: it works
 * without JS (Apply button) and submits on change with JS, also before React is ready (issue 1827). Changing anything goes back to page 1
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
  showLimit = true,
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
  /** false = no "Show:" select (search, T-04 198:4965); the page size is kept as a hidden field. */
  showLimit?: boolean;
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
  const submit = useListingSubmit();
  const form = useListingFields({ sort, limit });
  return (
    <form
      ref={form}
      method="get"
      action={action}
      data-early="submit"
      onSubmit={(e) => submit(e)}
      onChange={(e) => {
        answered(e.currentTarget);
        e.currentTarget.requestSubmit();
      }}
      className="flex min-w-0 flex-1 items-center gap-2 large-text:basis-full md:flex-none lg:gap-3"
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
      {showLimit ? (
        <Select
          name="limit"
          label={`${labels.show}:`}
          variant="inline"
          defaultValue={limit}
          options={limitOptions}
          className="max-lg:hidden"
        />
      ) : (
        <input type="hidden" name="limit" value={limit} />
      )}
      <Select
        name="sort"
        label={`${labels.sort}:`}
        variant="inline"
        defaultValue={sort}
        options={sortOptions}
        // Below lg the label is for screen readers only (the bar is one compact row).
        // Phones (M03 198:10830): the box alone, as wide as the Filters button. Tablets (TT-02
        // 255:32953): "Sort by:" and the choice as plain text. From lg: the toolbar select.
        className="min-w-0 flex-1 max-md:[&>div]:w-full max-md:[&>label]:sr-only md:flex-none md:max-lg:[&>div]:border-transparent md:max-lg:[&>div]:bg-transparent"
      />
      {view?.current === "list" ? <input type="hidden" name="view" value="list" /> : null}
      {view ? (
        // Phones (M03 198:10833): one 34 px button that switches to the other layout.
        <a
          href={view.current === "grid" ? view.listHref : view.gridHref}
          aria-label={view.current === "grid" ? view.list : view.grid}
          className="tap-target flex size-8.5 shrink-0 items-center justify-center rounded-sm border border-line-strong bg-surface-card text-fg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring md:hidden"
        >
          {view.current === "grid" ? <IconGrid size={16} /> : <IconList size={16} />}
        </a>
      ) : null}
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
