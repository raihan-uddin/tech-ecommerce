"use client";

import { cx } from "@technova/ui";
import {
  createContext,
  useContext,
  useId,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  initialVariant,
  variantFor,
  type OptionGroup,
  type VariantChoice,
} from "../../lib/catalog/variants.ts";

// Variant choice on the product page (issue 849; T-03 198:3423, M06 30:14959). The chosen variant
// lives in the URL (`?variant=<id>`), nowhere else: the page is static, so the server renders the
// first variant in stock and the browser reads the parameter once hydrated.

const PARAM = "variant";
const listeners = new Set<() => void>();

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  window.addEventListener("popstate", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("popstate", onChange);
  };
}

const readParam = () => new URLSearchParams(window.location.search).get(PARAM);

/** Puts the variant in the URL without a navigation and tells the page. */
function writeParam(id: string) {
  const url = new URL(window.location.href);
  url.searchParams.set(PARAM, id);
  window.history.replaceState(null, "", url);
  for (const notify of listeners) notify();
}

const Chosen = createContext<{ variants: readonly VariantChoice[]; current: VariantChoice } | null>(
  null,
);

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
  const value = useMemo(
    () => ({ variants, current: initialVariant(variants, requested)! }),
    [variants, requested],
  );
  return <Chosen value={value}>{children}</Chosen>;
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
  className,
}: {
  groups: readonly OptionGroup[];
  summaries: Record<string, string>;
  outOfStockLabel: string;
  className?: string;
}) {
  const { variants, current } = useChosen();
  const name = useId();
  return (
    <div data-variant={current.id} className={cx("flex flex-col gap-4", className)}>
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
                    onChange={() => target && writeParam(target.id)}
                    className="sr-only"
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
    </div>
  );
}
