"use client";

import {
  Button,
  buttonClasses,
  Checkbox,
  formatNumber,
  Modal,
  Select,
  TAKA,
  type SelectOption,
} from "@technova/ui";
import { IconFilter, IconMinus, IconPlus, IconSearch } from "@technova/ui/icons";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { FacetGroup } from "../../lib/catalog/facet-groups.ts";
import { PRICE_MAX, PRICE_MIN } from "../../lib/catalog/filters.ts";
import type { PriceBounds } from "../../lib/catalog/meili.ts";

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
  /** Sidebar (T-02 198:1929). */
  inStock: string;
  price: string;
  priceMin: string;
  priceMax: string;
  /** "{n} selected": the badge beside a group's name, for screen readers. */
  selected: string;
  searchBrand: string;
  /** "+ Show {n} more". */
  showMore: string;
  showLess: string;
  /** "{n} of {total} match “{q}”". */
  matches: string;
}

type Entries = readonly (readonly [string, string])[];

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const focusWithin =
  "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus-ring";

/** Rows shown before "+ Show N more" (T-02 198:1952). */
const VISIBLE = 7;
/** Facet groups open at first (T-02: Brand and the next two); the rest open when applied. */
const OPEN_GROUPS = 3;

const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (m, k: string) =>
    Object.hasOwn(values, k) ? String(values[k]) : m,
  );

const optionLabel = (template: string, label: string, n: number) =>
  fill(template, { label, n: formatNumber(n) });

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

/** One sidebar card (198:1930): the name, a count of applied values and a minus/plus toggle. */
function FilterGroup({
  label,
  applied,
  open,
  selected,
  children,
}: {
  label: string;
  applied: number;
  open: boolean;
  selected: string;
  children: ReactNode;
}) {
  return (
    <details
      open={open}
      className="group rounded-card border border-line-default bg-surface-card p-4.5"
    >
      <summary
        className={`flex cursor-pointer list-none items-center justify-between gap-2 rounded-xs text-body font-semibold text-fg-primary [&::-webkit-details-marker]:hidden ${focus}`}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate">{label}</span>
          {applied ? (
            <span className="rounded-lg bg-brand-primary px-1.5 py-px text-caption font-semibold text-brand-on-primary">
              <span aria-hidden="true">{applied}</span>
              <span className="sr-only">{fill(selected, { n: applied })}</span>
            </span>
          ) : null}
        </span>
        <IconMinus size={16} className="hidden shrink-0 text-fg-secondary group-open:block" />
        <IconPlus size={16} className="shrink-0 text-fg-secondary group-open:hidden" />
      </summary>
      <div role="group" aria-label={label} className="flex flex-col gap-3 pt-3">
        {children}
      </div>
    </details>
  );
}

/** Checkbox rows (198:1959): seven, then "+ Show N more"; a search field for the brand list. */
function OptionList({
  group,
  labels,
  searchable,
}: {
  group: FacetGroup;
  labels: FacetFiltersLabels;
  searchable: boolean;
}) {
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const needle = q.trim().toLowerCase();
  const matched = group.options.filter((o) => o.label.toLowerCase().includes(needle));
  // Ticked values past the seventh row stay in view.
  const extra = group.options.filter((o, i) => i >= VISIBLE && !o.checked).length;
  return (
    <>
      {searchable ? (
        <label
          className={`flex h-8.5 items-center gap-2 rounded-sm border border-line-default px-2.5 focus-within:border-brand-primary ${focusWithin}`}
        >
          <IconSearch size={14} className="shrink-0 text-fg-muted" />
          <input
            type="search"
            aria-label={labels.searchBrand}
            placeholder={labels.searchBrand}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            // Enter would submit the filter form; the field only narrows the list.
            onKeyDown={(e) => {
              if (e.key === "Enter") e.preventDefault();
            }}
            className="w-full min-w-0 bg-transparent text-caption text-fg-primary outline-none placeholder:text-fg-muted"
          />
        </label>
      ) : null}
      {group.options.map((o, i) => (
        // Rows out of view stay in the form, so a ticked value is never dropped.
        <div
          key={o.value}
          className="flex"
          hidden={needle ? !matched.includes(o) : !(all || i < VISIBLE || o.checked)}
        >
          <Checkbox
            name={group.param}
            value={o.value}
            defaultChecked={o.checked}
            label={optionLabel(labels.count, o.label, o.count)}
          />
        </div>
      ))}
      {needle ? (
        <p aria-live="polite" className="text-caption text-fg-muted">
          {fill(labels.matches, { n: matched.length, total: group.options.length, q: q.trim() })}
        </p>
      ) : extra ? (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll(!all)}
          className={`self-start rounded-xs text-body font-semibold text-brand-primary-text hover:underline ${focus}`}
        >
          {all ? labels.showLess : fill(labels.showMore, { n: extra })}
        </button>
      ) : null}
    </>
  );
}

/** Pill chips (198:1982) for a facet whose definition asks for them (`display: "chip"`). */
function ChipOptions({ group, countLabel }: { group: FacetGroup; countLabel: string }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {group.options.map((o) => (
        <label
          key={o.value}
          className={`inline-flex h-9 cursor-pointer items-center rounded-full border border-line-default bg-surface-card px-3.5 text-body font-medium whitespace-nowrap text-fg-secondary hover:border-brand-primary has-[:checked]:border-brand-primary has-[:checked]:bg-brand-primary-soft has-[:checked]:text-brand-primary-text ${focusWithin}`}
        >
          <input
            type="checkbox"
            name={group.param}
            value={o.value}
            defaultChecked={o.checked}
            aria-label={optionLabel(countLabel, o.label, o.count)}
            className="sr-only"
          />
          {o.label}
        </label>
      ))}
    </div>
  );
}

const thumb =
  "pointer-events-none absolute inset-0 size-full appearance-none bg-transparent outline-none " +
  "[&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:size-4.5 [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-brand-primary [&::-webkit-slider-thumb]:bg-surface-card " +
  "focus-visible:[&::-webkit-slider-thumb]:outline-2 focus-visible:[&::-webkit-slider-thumb]:outline-offset-2 focus-visible:[&::-webkit-slider-thumb]:outline-focus-ring " +
  "[&::-moz-range-track]:bg-transparent [&::-moz-range-thumb]:pointer-events-auto [&::-moz-range-thumb]:box-border [&::-moz-range-thumb]:size-4.5 [&::-moz-range-thumb]:cursor-pointer [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-brand-primary [&::-moz-range-thumb]:bg-surface-card " +
  "focus-visible:[&::-moz-range-thumb]:outline-2 focus-visible:[&::-moz-range-thumb]:outline-offset-2 focus-visible:[&::-moz-range-thumb]:outline-focus-ring";

/**
 * Price range (198:1930): a two-handle slider over the listing's lowest and highest price, with
 * min and max fields. A changed end is sent as `price_min` / `price_max` when a handle is let go
 * or a field is left; an end at the slider's limit is not sent (no filter).
 */
function PriceRange({
  bounds,
  applied,
  labels,
}: {
  bounds: PriceBounds;
  applied: { min?: number; max?: number };
  labels: FacetFiltersLabels;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState({
    min: applied.min ?? bounds.min,
    max: applied.max ?? bounds.max,
  });
  const [draft, setDraft] = useState<{ end: "min" | "max"; text: string } | null>(null);
  const [submit, setSubmit] = useState(0);
  // After the hidden fields hold the new range.
  useEffect(() => {
    if (submit) root.current?.closest("form")?.requestSubmit();
  }, [submit]);

  const clamp = (n: number) => Math.min(bounds.max, Math.max(bounds.min, n));
  const commit = (next: { min: number; max: number }) => {
    const min = Math.min(clamp(next.min), clamp(next.max));
    const max = Math.max(clamp(next.min), clamp(next.max));
    setRange({ min, max });
    const was = { min: applied.min ?? bounds.min, max: applied.max ?? bounds.max };
    if (min !== was.min || max !== was.max) setSubmit((n) => n + 1);
  };
  const span = bounds.max - bounds.min;
  const percent = (n: number) => `${((clamp(n) - bounds.min) / span) * 100}%`;

  const field = (end: "min" | "max") => (
    <label
      className={`flex h-9.5 min-w-0 flex-1 items-center rounded-sm border border-line-strong px-3 text-body text-fg-primary focus-within:border-brand-primary ${focusWithin}`}
    >
      <span className="font-semibold">{TAKA}</span>
      <input
        type="text"
        inputMode="numeric"
        aria-label={end === "min" ? labels.priceMin : labels.priceMax}
        value={draft?.end === end ? draft.text : formatNumber(range[end])}
        // The text is left alone while it is typed (grouping commas included): rewriting it,
        // or swapping it on focus, would drop the selection and move the caret.
        onChange={(e) => setDraft({ end, text: e.target.value.replace(/[^\d,]/g, "") })}
        onBlur={() => {
          const digits = draft?.end === end ? draft.text.replace(/,/g, "").slice(0, 9) : "";
          if (digits) commit({ ...range, [end]: Number(digits) });
          setDraft(null);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          // Leaving the field applies the value; Enter alone would submit the old one.
          e.preventDefault();
          e.currentTarget.blur();
        }}
        className="w-full min-w-0 bg-transparent outline-none"
      />
    </label>
  );

  const handle = (end: "min" | "max") => (
    <input
      type="range"
      aria-label={end === "min" ? labels.priceMin : labels.priceMax}
      min={bounds.min}
      max={bounds.max}
      step={bounds.step}
      value={clamp(range[end])}
      onChange={(e) => {
        const n = Number(e.target.value);
        setRange(
          end === "min"
            ? { ...range, min: Math.min(n, range.max) }
            : { ...range, max: Math.max(n, range.min) },
        );
      }}
      // Applied when the handle is let go; arrow keys apply on leaving it, not at every step.
      onPointerUp={() => commit(range)}
      onBlur={() => commit(range)}
      className={thumb}
    />
  );

  return (
    <div ref={root} className="flex flex-col gap-3">
      {range.min !== bounds.min ? <input type="hidden" name={PRICE_MIN} value={range.min} /> : null}
      {range.max !== bounds.max ? <input type="hidden" name={PRICE_MAX} value={range.max} /> : null}
      <div className="relative h-5">
        <span className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-line-default" />
        <span
          className="absolute top-1/2 h-1 -translate-y-1/2 bg-brand-primary"
          style={{ left: percent(range.min), right: `calc(100% - ${percent(range.max)})` }}
        />
        {handle("min")}
        {handle("max")}
      </div>
      <div className="flex items-center gap-2">
        {field("min")}
        <span className="text-body text-fg-muted">–</span>
        {field("max")}
      </div>
    </div>
  );
}

/**
 * Desktop filter sidebar (T-02 198:1929, F-02b 252:43209): one GET form with a card per group
 * (price range, availability, brand, the category's spec facets), each one collapsible. It keeps
 * the other listing parameters as hidden fields and drops `page`, so a change starts at page 1.
 * Submits when a box is ticked; without JS the Apply button submits.
 */
export function FacetSidebar({
  action,
  hidden,
  groups,
  price,
  inStock,
  labels,
}: {
  action: string;
  /** Parameters kept as hidden fields; availability and the filters are real fields here. */
  hidden: Entries;
  groups: readonly FacetGroup[];
  /** The price slider; null when the listing has no price range (then no price card). */
  price: { bounds: PriceBounds; applied: { min?: number; max?: number } } | null;
  /** Availability: ticked or not, and the in-stock count when the index gave one. */
  inStock: { checked: boolean; count?: number };
  labels: FacetFiltersLabels;
}) {
  return (
    <aside className="hidden lg:block">
      <form
        method="get"
        action={action}
        aria-label={labels.title}
        onChange={(e) => {
          // Text fields (brand search, price) are not choices: only a ticked box submits.
          if (e.target instanceof HTMLInputElement && e.target.type === "checkbox") {
            e.currentTarget.requestSubmit();
          }
        }}
        className="flex flex-col gap-3"
      >
        <Hidden entries={hidden} />
        {price ? (
          <FilterGroup
            label={labels.price}
            applied={price.applied.min !== undefined || price.applied.max !== undefined ? 1 : 0}
            open
            selected={labels.selected}
          >
            <PriceRange bounds={price.bounds} applied={price.applied} labels={labels} />
          </FilterGroup>
        ) : null}
        <FilterGroup
          label={labels.availability}
          applied={inStock.checked ? 1 : 0}
          open
          selected={labels.selected}
        >
          <div className="flex">
            <Checkbox
              name="in_stock"
              value="1"
              defaultChecked={inStock.checked}
              label={
                inStock.count === undefined
                  ? labels.inStock
                  : optionLabel(labels.count, labels.inStock, inStock.count)
              }
            />
          </div>
        </FilterGroup>
        {groups.map((g, i) => {
          const applied = g.options.filter((o) => o.checked).length;
          return (
            <FilterGroup
              key={g.param}
              label={g.label}
              applied={applied}
              open={i < OPEN_GROUPS || applied > 0}
              selected={labels.selected}
            >
              {g.display === "chip" ? (
                <ChipOptions group={g} countLabel={labels.count} />
              ) : (
                <OptionList group={g} labels={labels} searchable={g.param === "brand"} />
              )}
            </FilterGroup>
          );
        })}
        <noscript>
          <Button type="submit" variant="secondary" block>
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
