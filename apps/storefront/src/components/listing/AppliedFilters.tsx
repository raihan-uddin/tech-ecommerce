import { IconX } from "@technova/ui/icons";
import type { FacetGroup } from "../../lib/catalog/facet-groups.ts";
import { filterEntries, withoutValue } from "../../lib/catalog/filters.ts";
import type { ListingFilters } from "../../lib/catalog/meili.ts";

/** `path?query` from entries (repeated keys kept), or just `path`. */
export function listingHref(path: string, entries: readonly (readonly [string, string])[]) {
  const q = new URLSearchParams(entries.map(([k, v]) => [k, v])).toString();
  return q ? `${path}?${q}` : path;
}

const chip =
  "inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-body md:min-h-9 " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * Applied filter chips (#157): each one is a plain link that removes that value (no JS), plus
 * Clear all. `keep` = the other parameters that survive (q, sort, limit, in_stock); page resets.
 */
export function AppliedFilters({
  basePath,
  keep,
  filters,
  groups,
  labels,
}: {
  basePath: string;
  keep: readonly (readonly [string, string])[];
  filters: ListingFilters;
  groups: readonly FacetGroup[];
  labels: { applied: string; clearAll: string; remove: (label: string) => string };
}) {
  const applied = filterEntries(filters).map(([param, value]) => {
    const group = groups.find((g) => g.param === param);
    const label = group?.options.find((o) => o.value === value)?.label ?? value;
    const rest = filterEntries(withoutValue(filters, param, value));
    return { param, value, label, href: listingHref(basePath, [...keep, ...rest]) };
  });
  if (!applied.length) return null;
  return (
    <nav aria-label={labels.applied}>
      <ul className="flex flex-wrap items-center gap-2">
        {applied.map((a) => (
          <li key={`${a.param}=${a.value}`}>
            <a
              href={a.href}
              aria-label={labels.remove(a.label)}
              className={`${chip} border-brand-primary bg-brand-primary-soft text-brand-primary-text`}
            >
              {a.label}
              <IconX size={16} />
            </a>
          </li>
        ))}
        <li>
          <a
            href={listingHref(basePath, keep)}
            className={`${chip} border-transparent font-semibold text-brand-primary-text hover:underline`}
          >
            {labels.clearAll}
          </a>
        </li>
      </ul>
    </nav>
  );
}
