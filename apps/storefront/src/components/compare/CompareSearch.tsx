"use client";

import { cx } from "@technova/ui";
import { IconSearch } from "@technova/ui/icons";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { COMPARE_MAX } from "../../lib/compare.ts";
import { setCompare } from "../../lib/compare-store.ts";
import { normaliseSuggestQuery } from "../../lib/suggest-query.ts";
import type { SearchSuggestions } from "../../app/api/search/suggest/route.ts";
import { pageHref } from "./CompareView.tsx";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * "Add product…" (T-05 198:5863): search the catalogue (the header's suggestions,
 * /api/search/suggest) and add a result to the comparison. Hidden when 4 are chosen.
 */
export function CompareSearch({
  ids,
  prefix,
  locale,
  labels,
  className,
}: {
  ids: readonly string[];
  prefix: string;
  locale: string;
  labels: { placeholder: string; label: string; noMatches: string };
  className?: string;
}) {
  const router = useRouter();
  const listId = useId();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SearchSuggestions["products"] | null>(null);

  useEffect(() => {
    if (q.trim().length < 2) {
      setResults(null);
      return;
    }
    const ctl = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/search/suggest?${new URLSearchParams({ q: normaliseSuggestQuery(q), locale })}`, {
        signal: ctl.signal,
      })
        .then((r) => (r.ok ? (r.json() as Promise<SearchSuggestions>) : null))
        .then((data) => setResults(data?.products ?? []))
        .catch(() => {});
    }, 250);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [q, locale]);

  if (ids.length >= COMPARE_MAX) return null;
  const shown = results?.filter((p) => !ids.includes(p.id));

  return (
    <div className={cx("relative print:hidden", className)}>
      <label className="flex h-9 large-text:h-auto items-center gap-2 rounded-md border border-line-strong bg-surface-card px-2.5 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus-ring">
        <IconSearch size={14} className="text-fg-muted" />
        <span className="sr-only">{labels.label}</span>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.currentTarget.value)}
          placeholder={labels.placeholder}
          aria-controls={listId}
          autoComplete="off"
          className="w-full min-w-0 bg-transparent text-caption text-fg-primary outline-none placeholder:text-fg-muted"
        />
      </label>
      <div id={listId} aria-live="polite">
        {shown ? (
          shown.length ? (
            <ul className="absolute inset-x-0 top-full z-20 mt-1 flex flex-col rounded-md border border-line-default bg-surface-card py-1 shadow-overlay">
              {shown.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => {
                      const next = [...ids, p.id];
                      setCompare(next);
                      router.push(pageHref(prefix, next));
                    }}
                    className={cx(
                      "flex min-h-11 w-full items-center px-3 py-2 text-start text-caption text-fg-primary hover:bg-surface-page",
                      focus,
                    )}
                  >
                    <span lang={p.lang}>{p.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="absolute inset-x-0 top-full z-20 mt-1 rounded-md border border-line-default bg-surface-card p-3 text-caption text-fg-secondary shadow-overlay">
              {labels.noMatches}
            </p>
          )
        ) : null}
      </div>
    </div>
  );
}
