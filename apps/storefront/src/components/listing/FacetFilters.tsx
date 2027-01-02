"use client";

import { Button, buttonClasses, Checkbox, formatNumber, Modal, TAKA } from "@technova/ui";
import { IconFilter, IconMinus, IconPlus, IconSearch } from "@technova/ui/icons";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { FacetGroup } from "../../lib/catalog/facet-groups.ts";
import { PRICE_MAX, PRICE_MIN } from "../../lib/catalog/filters.ts";
import type { PriceBounds } from "../../lib/catalog/meili.ts";
import { answered } from "../../lib/early-tap.ts";
import { useEarlyTap } from "../useEarlyTap.ts";
import { ListingLink } from "./ListingLink.tsx";
import { useListingFields, useListingSubmit } from "./useListingNav.ts";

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
  reset: string;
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
          className={`flex h-8.5 large-text:h-auto items-center gap-2 rounded-sm border border-line-default px-2.5 focus-within:border-brand-primary ${focusWithin}`}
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

/**
 * Pill chips (198:1982) for a facet whose definition asks for them (`display: "chip"`).
 * The sheet draws them 30 px high; the sidebar draws them 36 px. Both keep a 44 px hit area.
 */
function ChipOptions({
  group,
  countLabel,
  small = false,
}: {
  group: FacetGroup;
  countLabel: string;
  /** The filter sheet's chips (M04 27:15259): 30 px high, 12 px text. */
  small?: boolean;
}) {
  return (
    <div className={small ? "flex flex-wrap gap-x-2 gap-y-4" : "flex flex-wrap gap-1.5"}>
      {group.options.map((o) => (
        <label
          key={o.value}
          className={`tap-target inline-flex min-w-11 cursor-pointer items-center justify-center rounded-full border border-line-default bg-surface-card font-medium ${small ? "h-7.5 large-text:h-auto px-3 text-caption" : "h-9 px-3.5 text-body"} whitespace-nowrap text-fg-secondary hover:border-brand-primary has-[:checked]:border-brand-primary has-[:checked]:bg-brand-primary-soft has-[:checked]:text-brand-primary-text ${focusWithin}`}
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
  "absolute inset-y-0 h-full appearance-none bg-transparent outline-none " +
  "[&::-webkit-slider-thumb]:size-4.5 [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-brand-primary [&::-webkit-slider-thumb]:bg-surface-card " +
  "focus-visible:[&::-webkit-slider-thumb]:outline-2 focus-visible:[&::-webkit-slider-thumb]:outline-offset-2 focus-visible:[&::-webkit-slider-thumb]:outline-focus-ring " +
  "[&::-moz-range-track]:bg-transparent [&::-moz-range-thumb]:box-border [&::-moz-range-thumb]:size-4.5 [&::-moz-range-thumb]:cursor-pointer [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-brand-primary [&::-moz-range-thumb]:bg-surface-card " +
  "focus-visible:[&::-moz-range-thumb]:outline-2 focus-visible:[&::-moz-range-thumb]:outline-offset-2 focus-visible:[&::-moz-range-thumb]:outline-focus-ring";

/**
 * Price range (198:1930; sheet M04 27:15252): a two-handle slider over the listing's lowest and
 * highest price. The track is two native sliders side by side, split between the handles, so
 * they never lie on top of each other. An end at the slider's limit is not sent (no filter).
 *
 * `variant`: "sidebar" has min and max fields and applies a change when a handle is let go or a
 * field is left; "sheet" shows the range as text, has a 44 px tall touch track and applies
 * nothing by itself (the sheet's button submits).
 */
function PriceRange({
  bounds,
  applied,
  labels,
  variant = "sidebar",
}: {
  bounds: PriceBounds;
  applied: { min?: number; max?: number };
  labels: FacetFiltersLabels;
  variant?: "sidebar" | "sheet";
}) {
  const root = useRef<HTMLDivElement>(null);
  const sheet = variant === "sheet";
  const [range, setRange] = useState({
    min: applied.min ?? bounds.min,
    max: applied.max ?? bounds.max,
  });
  const clamp = (n: number) => Math.min(bounds.max, Math.max(bounds.min, n));
  // Where the two sliders meet: half-way between the handles, on a step. It moves only when a
  // handle is let go, so a slider keeps its size while it is dragged.
  const middle = (r: { min: number; max: number }) =>
    clamp(Math.round((clamp(r.min) + clamp(r.max)) / 2 / bounds.step) * bounds.step);
  const [split, setSplit] = useState(() => middle(range));
  const [draft, setDraft] = useState<{ end: "min" | "max"; text: string } | null>(null);
  const [submit, setSubmit] = useState(0);
  // After the hidden fields hold the new range.
  useEffect(() => {
    if (submit) root.current?.closest("form")?.requestSubmit();
  }, [submit]);

  const commit = (next: { min: number; max: number }) => {
    const min = Math.min(clamp(next.min), clamp(next.max));
    const max = Math.max(clamp(next.min), clamp(next.max));
    setRange({ min, max });
    setSplit(middle({ min, max }));
    const was = { min: applied.min ?? bounds.min, max: applied.max ?? bounds.max };
    if (!sheet && (min !== was.min || max !== was.max)) setSubmit((n) => n + 1);
  };
  const span = bounds.max - bounds.min;
  const at = (n: number) => ((clamp(n) - bounds.min) / span) * 100;
  // A native thumb's centre travels from half a thumb inside one end of its slider to half a
  // thumb inside the other (the thumb is spacing 4.5 wide).
  const half = "calc(var(--spacing) * 2.25)";
  const centre = (value: number, from: number, to: number, start: number, width: number) =>
    `calc(${start}% + ${half} + ${to > from ? (value - from) / (to - from) : 0} * (${width}% - 2 * ${half}))`;
  const minAt = centre(clamp(range.min), bounds.min, split, 0, at(split));
  const maxAt = centre(clamp(range.max), split, bounds.max, at(split), 100 - at(split));

  const field = (end: "min" | "max") => (
    <label
      className={`flex h-9.5 large-text:h-auto min-w-0 flex-1 items-center rounded-sm border border-line-strong px-3 text-body text-fg-primary focus-within:border-brand-primary ${focusWithin}`}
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

  const handle = (end: "min" | "max") => {
    const [from, to] = end === "min" ? [bounds.min, split] : [split, bounds.max];
    // A slider with nothing to choose from (both handles at one end) takes no room.
    if (to <= from) return null;
    return (
      <input
        type="range"
        aria-label={end === "min" ? labels.priceMin : labels.priceMax}
        min={from}
        max={to}
        step={bounds.step}
        value={Math.min(to, Math.max(from, clamp(range[end])))}
        onChange={(e) => setRange({ ...range, [end]: Number(e.target.value) })}
        // Applied when the handle is let go; arrow keys apply on leaving it, not at every step.
        onPointerUp={() => commit(range)}
        onBlur={() => commit(range)}
        style={
          end === "min"
            ? { left: 0, width: `${at(split)}%` }
            : { left: `${at(split)}%`, width: `${100 - at(split)}%` }
        }
        className={thumb}
      />
    );
  };

  return (
    <div ref={root} className="flex flex-col gap-3">
      {range.min !== bounds.min ? <input type="hidden" name={PRICE_MIN} value={range.min} /> : null}
      {range.max !== bounds.max ? <input type="hidden" name={PRICE_MAX} value={range.max} /> : null}
      {/* The sheet's track is 44 px tall for touch; its look is the same 20 px slider. */}
      <div className={sheet ? "relative -my-3 h-11" : "relative h-5"}>
        <span className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-line-default" />
        <span
          className="absolute top-1/2 h-1 -translate-y-1/2 bg-brand-primary"
          style={{ left: minAt, right: `calc(100% - ${maxAt})` }}
        />
        {handle("min")}
        {handle("max")}
      </div>
      {sheet ? (
        <p className="text-caption text-fg-secondary">
          {TAKA}
          {formatNumber(range.min)} – {TAKA}
          {formatNumber(range.max)}
        </p>
      ) : (
        <div className="flex items-center gap-2">
          {field("min")}
          <span className="text-body text-fg-muted">–</span>
          {field("max")}
        </div>
      )}
    </div>
  );
}

/**
 * Desktop filter sidebar (T-02 198:1929, F-02b 252:43209): one GET form with a card per group
 * (price range, availability, brand, the category's spec facets), each one collapsible. It keeps
 * the other listing parameters as hidden fields and drops `page`, so a change starts at page 1.
 * Submits when a box is ticked, also before React is ready (issue 1827); without JS the Apply
 * button submits, and phones, which have no filter sheet then, show this sidebar too.
 */
export function FacetSidebar({
  action,
  hidden,
  groups,
  price,
  inStock,
  categories,
  labels,
}: {
  action: string;
  /** Parameters kept as hidden fields; availability and the filters are real fields here. */
  hidden: Entries;
  groups: readonly FacetGroup[];
  /** Search (T-04 198:4948): a first card of category links with counts, the picked one marked. */
  categories?: {
    title: string;
    items: readonly { label: string; href: string; current: boolean }[];
  };
  /** The price slider; null when the listing has no price range (then no price card). */
  price: { bounds: PriceBounds; applied: { min?: number; max?: number } } | null;
  /** Availability: ticked or not, and the in-stock count when the index gave one. */
  inStock: { checked: boolean; count?: number };
  labels: FacetFiltersLabels;
}) {
  const submit = useListingSubmit();
  const form = useListingFields();
  return (
    <aside className="hidden lg:block noscript:block">
      <form
        ref={form}
        method="get"
        action={action}
        aria-label={labels.title}
        data-early="submit"
        onSubmit={(e) => submit(e)}
        onChange={(e) => {
          // Text fields (brand search, price) are not choices: only a ticked box submits.
          if (e.target instanceof HTMLInputElement && e.target.type === "checkbox") {
            answered(e.currentTarget);
            e.currentTarget.requestSubmit();
          }
        }}
        className="flex flex-col gap-3"
      >
        <Hidden entries={hidden} />
        {categories?.items.length ? (
          <FilterGroup label={categories.title} applied={0} open selected={labels.selected}>
            {categories.items.map((c) => (
              <a
                key={c.href}
                href={c.href}
                aria-current={c.current ? "true" : undefined}
                className={`self-start rounded-xs text-body hover:text-brand-primary-text ${c.current ? "font-semibold text-fg-primary" : "text-fg-secondary"} ${focus}`}
              >
                {c.label}
              </a>
            ))}
          </FilterGroup>
        ) : null}
        {price ? (
          <FilterGroup
            label={labels.price}
            applied={price.applied.min !== undefined || price.applied.max !== undefined ? 1 : 0}
            open
            selected={labels.selected}
          >
            <PriceRange
              // New server values (another availability, a removed chip) start the slider over.
              key={`${price.bounds.min}-${price.bounds.max}-${price.applied.min}-${price.applied.max}`}
              bounds={price.bounds}
              applied={price.applied}
              labels={labels}
            />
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
 * Phone and tablet filter sheet (M04 27:15175): the Filters button (with the number of applied
 * filters) and a bottom sheet with a drag-handle bar, "Filters", a red "Clear all", the price
 * slider, a row of chips per facet group, the in-stock checkbox, then Reset and "Show N results"
 * in one GET form. Nothing is applied until "Show results". The button carries the current
 * result count until a choice changes (the new count is only known after the search runs).
 * Sorting is in the toolbar beside the button, not in the sheet.
 */
export function FilterSheet({
  action,
  hidden,
  groups,
  price,
  labels,
  appliedCount,
  inStock,
  clearHref,
}: {
  action: string;
  /** Parameters kept as hidden fields; availability and the filters are real fields here. */
  hidden: Entries;
  groups: readonly FacetGroup[];
  /** The price slider; null when the listing has no price range. */
  price: { bounds: PriceBounds; applied: { min?: number; max?: number } } | null;
  labels: FacetFiltersLabels;
  appliedCount: number;
  inStock: boolean;
  clearHref: string;
}) {
  const [open, setOpen] = useState(false);
  const submit = useListingSubmit(true);
  // Focus the sheet's heading on open, so its name is announced and "Clear all" (which drops every
  // filter) is never the element under a first Enter press (#977 review).
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [changed, setChanged] = useState(false);
  const opener = useEarlyTap(() => {
    setChanged(false);
    setOpen(true);
  });
  const heading = "text-body font-semibold text-fg-primary";
  return (
    <div className="shrink-0 max-md:min-w-0 max-md:flex-1 lg:hidden noscript:hidden">
      <Button
        variant="secondary"
        block
        // M03 198:10827 and TT-02 255:32940: 38 px on phones (44 px tap area), 41 px on tablets.
        className="tap-target max-lg:py-0! max-md:min-h-9.5! max-md:rounded-sm md:max-lg:min-h-10.25!"
        icon={<IconFilter size={16} />}
        aria-haspopup="dialog"
        {...opener}
      >
        {appliedCount ? `${labels.open} (${appliedCount})` : labels.open}
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={labels.title}
        closeLabel={labels.close}
        initialFocus={titleRef}
        className="gap-3.5! large-text:scroll-pb-48"
        header={(titleId) => (
          <>
            <span aria-hidden="true" className="h-1 w-10 shrink-0 rounded-full bg-line-strong" />
            <div className="flex items-start justify-between gap-3">
              <h2
                id={titleId}
                ref={titleRef}
                tabIndex={-1}
                className="text-h2 text-fg-primary outline-none"
              >
                {labels.title}
              </h2>
              <ListingLink
                href={clearHref}
                onClick={() => setOpen(false)}
                className={`tap-target rounded-xs text-body font-semibold text-status-danger-text hover:underline ${focus}`}
              >
                {labels.clearAll}
              </ListingLink>
            </div>
            {/* No close button in the design: tapping outside or Esc closes. Keyboard and
                screen-reader users get this one, shown when it has focus. */}
            <button
              type="button"
              onClick={() => setOpen(false)}
              className={`sr-only rounded-xs text-body font-semibold text-brand-primary-text focus:not-sr-only focus:self-start ${focus}`}
            >
              {labels.close}
            </button>
          </>
        )}
      >
        <form
          method="get"
          action={action}
          aria-label={labels.title}
          onChange={() => setChanged(true)}
          onSubmit={(e) => submit(e, () => setOpen(false))}
          className="flex flex-col gap-3.5"
        >
          <Hidden entries={hidden} />
          {price ? (
            <div role="group" aria-label={labels.price} className="flex flex-col gap-3.5">
              <p aria-hidden="true" className={heading}>
                {labels.price}
              </p>
              <PriceRange
                key={`${price.bounds.min}-${price.bounds.max}-${price.applied.min}-${price.applied.max}`}
                bounds={price.bounds}
                applied={price.applied}
                labels={labels}
                variant="sheet"
              />
            </div>
          ) : null}
          {groups.map((g) => (
            <div key={g.param} role="group" aria-label={g.label} className="flex flex-col gap-3.5">
              <p aria-hidden="true" className={heading}>
                {g.label}
              </p>
              <ChipOptions group={g} countLabel={labels.count} small />
            </div>
          ))}
          <Checkbox name="in_stock" value="1" defaultChecked={inStock} label={labels.inStockOnly} />
          {/* Stays in view while the groups scroll (the sheet's padding is pulled back). */}
          <div className="sticky -bottom-5 -mx-5 flex items-center gap-2.5 border-t border-line-default bg-surface-card px-5 py-3 md:-bottom-7 md:-mx-7 md:px-7">
            <ListingLink
              href={clearHref}
              onClick={() => setOpen(false)}
              className={buttonClasses({ variant: "secondary", size: "lg" })}
            >
              {labels.reset}
            </ListingLink>
            <Button type="submit" size="lg" className="flex-1">
              {changed ? labels.showResults : labels.showCount}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
