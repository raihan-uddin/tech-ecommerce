import { ListingLink } from "./ListingLink.tsx";
import { IconX } from "@technova/ui/icons";
import type { FacetGroup } from "../../lib/catalog/facet-groups.ts";
import {
  filterEntries,
  PRICE_MAX,
  PRICE_MIN,
  PRICE_PARAM,
  withoutValue,
} from "../../lib/catalog/filters.ts";
import type { ListingFilters } from "../../lib/catalog/meili.ts";

/** `path?query` from entries (repeated keys kept), or just `path`. */
export function listingHref(path: string, entries: readonly (readonly [string, string])[]) {
  const q = new URLSearchParams(entries.map(([k, v]) => [k, v])).toString();
  return q ? `${path}?${q}` : path;
}

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * Active filter chips (T-02 198:2031, #157): each one is a plain link that removes that value
 * (no JS), then Clear all. Availability and the price range are chips too. `keep` = the other
 * parameters that survive (q, sort, limit, in_stock); page resets.
 */
export function AppliedFilters({
  basePath,
  keep,
  filters,
  groups,
  inStock,
  labels,
}: {
  basePath: string;
  keep: readonly (readonly [string, string])[];
  filters: ListingFilters;
  groups: readonly FacetGroup[];
  /** `in_stock=1` is applied (it is one of `keep`). */
  inStock: boolean;
  labels: {
    applied: string;
    clearAll: string;
    inStock: string;
    /** The price range as text, e.g. "৳1,000 – ৳5,000". */
    price: string;
    remove: (label: string) => string;
  };
}) {
  const all = filterEntries(filters);
  const others = keep.filter(([k]) => k !== "in_stock");
  const applied = [
    ...(inStock
      ? [
          {
            key: "in_stock",
            label: labels.inStock,
            href: listingHref(basePath, [...others, ...all]),
          },
        ]
      : []),
    ...all
      .filter(([param]) => param !== PRICE_MIN && param !== PRICE_MAX)
      .map(([param, value]) => {
        const group = groups.find((g) => g.param === param);
        const label = group?.options.find((o) => o.value === value)?.label ?? value;
        const rest = filterEntries(withoutValue(filters, param, value));
        return {
          key: `${param}=${value}`,
          label,
          href: listingHref(basePath, [...keep, ...rest]),
        };
      }),
    ...(filters.price
      ? [
          {
            key: PRICE_PARAM,
            label: labels.price,
            href: listingHref(basePath, [
              ...keep,
              ...filterEntries(withoutValue(filters, PRICE_PARAM, "")),
            ]),
          },
        ]
      : []),
  ];
  if (!applied.length) return null;
  return (
    <nav aria-label={labels.applied} className="flex items-start gap-2">
      {/* Level with the first row of chips (44 px on phones, 36 from md). */}
      <span
        aria-hidden="true"
        className="shrink-0 py-3 text-body font-medium text-fg-secondary md:py-2"
      >
        {labels.applied}:
      </span>
      <ul className="flex min-w-0 flex-wrap items-center gap-2">
        {applied.map((a) => (
          <li key={a.key}>
            <ListingLink
              href={a.href}
              aria-label={labels.remove(a.label)}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border border-brand-primary bg-brand-primary-soft px-3.5 text-body font-medium text-brand-primary-text md:min-h-9 ${focus}`}
            >
              {a.label}
              <IconX size={14} />
            </ListingLink>
          </li>
        ))}
        <li>
          <ListingLink
            href={listingHref(basePath, others)}
            className={`tap-target inline-flex items-center rounded-xs text-body font-semibold text-status-danger-text hover:underline ${focus}`}
          >
            {labels.clearAll}
          </ListingLink>
        </li>
      </ul>
    </nav>
  );
}
