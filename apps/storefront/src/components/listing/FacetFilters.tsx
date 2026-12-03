"use client";

import { Button, buttonClasses, Checkbox, Modal, Select, type SelectOption } from "@technova/ui";
import { IconFilter } from "@technova/ui/icons";
import { useState } from "react";
import type { FacetGroup } from "../../lib/catalog/facet-groups.ts";

export interface FacetFiltersLabels {
  title: string;
  open: string;
  apply: string;
  showResults: string;
  /** "Show 17 results": the current result count, already filled in. */
  showCount: string;
  clearAll: string;
  close: string;
  /** "{label} ({n})" with {label} and {n} filled in per option. */
  count: string;
  availability: string;
  inStockOnly: string;
  sort: string;
}

type Entries = readonly (readonly [string, string])[];

const optionLabel = (template: string, label: string, n: number) =>
  template.replace("{label}", label).replace("{n}", String(n));

function Hidden({ entries }: { entries: Entries }) {
  return entries.map(([name, value], i) => (
    <input key={`${name}-${i}`} type="hidden" name={name} value={value} />
  ));
}

function Groups({ groups, countLabel }: { groups: readonly FacetGroup[]; countLabel: string }) {
  return groups.map((g) => (
    <fieldset key={g.param} className="flex flex-col gap-2">
      <legend className="mb-1 text-body font-semibold text-fg-primary">{g.label}</legend>
      {g.options.map((o) => (
        <Checkbox
          key={o.value}
          name={g.param}
          value={o.value}
          defaultChecked={o.checked}
          label={optionLabel(countLabel, o.label, o.count)}
        />
      ))}
    </fieldset>
  ));
}

/**
 * Desktop filter sidebar (T-02 198:1945, #156): one GET form of checkbox groups. It keeps the
 * other listing parameters as hidden fields and drops `page`, so a change starts at page 1.
 * Submits on change; without JS the Apply button submits.
 */
export function FacetSidebar({
  action,
  hidden,
  groups,
  labels,
}: {
  action: string;
  hidden: Entries;
  groups: readonly FacetGroup[];
  labels: FacetFiltersLabels;
}) {
  if (!groups.length) return null;
  return (
    <aside className="hidden rounded-card border border-line-default bg-surface-card p-4 lg:block">
      <h2 className="mb-3 text-body-lg font-semibold text-fg-primary">{labels.title}</h2>
      <form
        method="get"
        action={action}
        aria-label={labels.title}
        onChange={(e) => e.currentTarget.requestSubmit()}
        className="flex flex-col gap-5"
      >
        <Hidden entries={hidden} />
        <Groups groups={groups} countLabel={labels.count} />
        <noscript>
          <Button type="submit" variant="secondary">
            {labels.apply}
          </Button>
        </noscript>
      </form>
    </aside>
  );
}

/**
 * Phone and tablet filter sheet (M03 27:15015, #158; issue 762): the Filters button and a bottom
 * sheet with sort, availability and the facet groups in one GET form. Nothing is applied until
 * "Show results". The button carries the current result count until a choice changes (the new
 * count is only known after the search runs).
 */
export function FilterSheet({
  action,
  hidden,
  groups,
  labels,
  appliedCount,
  sort,
  sortOptions,
  inStock,
  clearHref,
}: {
  action: string;
  /** Parameters kept as hidden fields; sort and availability are real fields here. */
  hidden: Entries;
  groups: readonly FacetGroup[];
  labels: FacetFiltersLabels;
  appliedCount: number;
  sort: string;
  sortOptions: readonly SelectOption[];
  inStock: boolean;
  clearHref: string;
}) {
  const [open, setOpen] = useState(false);
  const [changed, setChanged] = useState(false);
  return (
    <div className="min-w-0 flex-1 lg:hidden">
      <Button
        variant="secondary"
        block
        // As tall as the sort select next to it.
        className="h-full"
        icon={<IconFilter size={18} />}
        aria-haspopup="dialog"
        onClick={() => {
          setChanged(false);
          setOpen(true);
        }}
      >
        {appliedCount ? `${labels.open} (${appliedCount})` : labels.open}
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={labels.title}
        closeLabel={labels.close}
      >
        <form
          method="get"
          action={action}
          aria-label={labels.title}
          onChange={() => setChanged(true)}
          className="flex flex-col gap-5"
        >
          <Hidden entries={hidden} />
          <Select name="sort" label={labels.sort} defaultValue={sort} options={sortOptions} />
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-body font-semibold text-fg-primary">
              {labels.availability}
            </legend>
            <Checkbox
              name="in_stock"
              value="1"
              defaultChecked={inStock}
              label={labels.inStockOnly}
            />
          </fieldset>
          <Groups groups={groups} countLabel={labels.count} />
          {/* Stays in view while the groups scroll (the sheet's padding is pulled back). */}
          <div className="sticky -bottom-5 -mx-5 flex items-center gap-3 border-t border-line-default bg-surface-card px-5 py-3 md:-bottom-7 md:-mx-7 md:px-7">
            <a href={clearHref} className={buttonClasses({ variant: "ghost" })}>
              {labels.clearAll}
            </a>
            <Button type="submit" className="flex-1">
              {changed ? labels.showResults : labels.showCount}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
