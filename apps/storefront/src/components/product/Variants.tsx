"use client";

import { cx } from "@technova/ui";
import {
  createContext,
  useContext,
  useId,
  useMemo,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import {
  initialVariant,
  variantFor,
  variantIdFromLocation,
  variantInHash,
  type OptionGroup,
  type VariantChoice,
} from "../../lib/catalog/variants.ts";

// Variant choice on the product page (issue 849; T-03 198:3423, M06 30:14959). The chosen variant
// lives in the URL hash (`#variant=<id>`), nowhere else: the page is static, so the server renders
// the first variant in stock and the browser reads the URL once hydrated. A chip uses replaceState
// on the hash only. GA4 keeps "Page changes based on browser history events" on, and that compares
// the URL without the fragment, so a chip is not a page view (issue 1049). `?variant=` still opens
// that variant; it is not rewritten, because dropping the query would be a new page.

const listeners = new Set<() => void>();

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  window.addEventListener("popstate", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("popstate", onChange);
  };
}

const readParam = () => variantIdFromLocation(window.location.search, window.location.hash);

/** Puts the variant in the hash without a navigation and tells the page. */
function writeParam(id: string) {
  window.history.replaceState(null, "", variantInHash(window.location.href, id));
  for (const notify of listeners) notify();
}

const ignoreAdding: (busy: boolean) => void = () => {};
/** Add to Cart reports while its submit is in flight. No provider: nothing to lock. */
const ReportAdding = createContext<(busy: boolean) => void>(ignoreAdding);

export function useReportAdding(): (busy: boolean) => void {
  return useContext(ReportAdding);
}

const Chosen = createContext<{
  variants: readonly VariantChoice[];
  current: VariantChoice;
  adding: boolean;
} | null>(null);

function useChosen() {
  const chosen = useContext(Chosen);
  if (!chosen) throw new Error("VariantProvider is missing");
  return chosen;
}

/** Around the parts of a product page that depend on the chosen variant. */
export function VariantProvider({
  variants,
  children,
}: {
  variants: readonly VariantChoice[];
  children: ReactNode;
}) {
  // The server (and hydration) has no URL parameter: the first variant in stock.
  const requested = useSyncExternalStore(subscribe, readParam, () => null);
  // Chips lock while Add to Cart is in flight: the form is keyed by variant, so a switch
  // would unmount it and the finished add would never open the drawer (issue 1049).
  const [adding, setAdding] = useState(false);
  const value = useMemo(
    () => ({ variants, current: initialVariant(variants, requested)!, adding }),
    [variants, requested, adding],
  );
  return (
    <ReportAdding value={setAdding}>
      <Chosen value={value}>{children}</Chosen>
    </ReportAdding>
  );
}

/** One server-rendered view per variant id; shows the chosen variant's. */
export function VariantSlot({ views }: { views: Record<string, ReactNode> }) {
  return views[useChosen().current.id];
}

/**
 * The option chips: one radio group per product option. A value that no variant has together
 * with the choices before it is disabled; a value whose variant is out of stock can be chosen
 * and says so. `summaries` (price and stock per variant) is read out after a change.
 */
export function VariantSelector({
  groups,
  summaries,
  outOfStockLabel,
  busyLabel,
  className,
}: {
  groups: readonly OptionGroup[];
  summaries: Record<string, string>;
  outOfStockLabel: string;
  /** Read out while an add is in flight and the chips ignore input. */
  busyLabel: string;
  className?: string;
}) {
  const { variants, current, adding } = useChosen();
  const name = useId();
  // aria-disabled, not the disabled attribute: an impossible combination already uses that,
  // and these chips stay in the tab order. Clicks and arrows are ignored until the add ends.
  const hold = adding
    ? {
        "aria-disabled": true as const,
        onMouseDown: (e: MouseEvent) => e.preventDefault(),
        onClick: (e: MouseEvent) => e.preventDefault(),
        onKeyDown: (e: KeyboardEvent) => {
          if (e.key === " " || e.key.startsWith("Arrow")) e.preventDefault();
        },
      }
    : {};
  return (
    <div
      data-variant={current.id}
      className={cx("flex flex-col gap-4", adding && "opacity-60", className)}
    >
      {groups.map((group, index) => (
        <fieldset key={group.id} role="radiogroup" className="min-w-0">
          {/* Option names and values are catalogue text: English on /bn too (HANDOFF §2). */}
          <legend lang="en" className="pb-2 text-body font-semibold text-fg-primary">
            {group.title}
          </legend>
          <div lang="en" className="flex flex-wrap gap-2">
            {group.values.map((value) => {
              const target = variantFor(variants, groups, current, index, value);
              const checked = current.options[group.id] === value;
              // Marked only on a chip not chosen yet: the stock badge speaks for the chosen one.
              const leadsToOut = !checked && target?.outOfStock;
              return (
                <label
                  key={value}
                  className={cx(
                    "tap-target inline-flex items-center rounded-full border px-3.5 py-1.75 text-body font-medium",
                    "has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus-ring",
                    checked
                      ? "border-brand-primary bg-brand-primary-soft text-brand-primary-text"
                      : "border-line-default bg-surface-card text-fg-secondary",
                    target
                      ? "cursor-pointer hover:border-brand-primary"
                      : "cursor-not-allowed border-dashed opacity-50",
                    leadsToOut && "line-through",
                  )}
                >
                  <input
                    type="radio"
                    name={`${name}-${group.id}`}
                    value={value}
                    checked={checked}
                    disabled={!target}
                    onChange={() => !adding && target && writeParam(target.id)}
                    className="sr-only"
                    {...hold}
                  />
                  {value}
                  {leadsToOut ? <span className="sr-only">, {outOfStockLabel}</span> : null}
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}
      <p role="status" className="sr-only">
        {summaries[current.id]}
      </p>
      <p role="status" className="sr-only" {...(adding ? { "data-variant-busy": "" } : {})}>
        {adding ? busyLabel : ""}
      </p>
    </div>
  );
}
