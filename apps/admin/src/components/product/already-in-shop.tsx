"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { NEW_PRODUCT, PRODUCTS } from "../../lib/messages.ts";
import { MATCH_WAIT_MS, matchPath, matchQuery, type Match } from "../../lib/new-product.ts";

const T = NEW_PRODUCT.already;

/**
 * "Already in the shop?" (issue 2368): while a name or SKU is typed, up to five products that
 * already have it, each opening in a new tab so the typing stays. It only suggests: it never
 * blocks creating, and says nothing when the search fails or finds nothing.
 */
export function AlreadyInShop({ typed }: { typed: string }) {
  const id = useId();
  const [q, setQ] = useState<string | null>(null);
  useEffect(() => {
    const next = matchQuery(typed);
    const timer = setTimeout(() => setQ(next), next ? MATCH_WAIT_MS : 0);
    return () => clearTimeout(timer);
  }, [typed]);
  const search = useQuery({
    queryKey: ["already-in-shop", q],
    queryFn: () => adminFetch<{ products: Match[] }>(matchPath(q!)),
    enabled: q !== null,
    retry: false,
    staleTime: 30_000,
  });
  const found = q && search.isSuccess ? search.data.products : [];

  return (
    <div aria-live="polite" className="empty:hidden">
      {found.length ? (
        <section
          aria-labelledby={id}
          className="flex flex-col gap-2 rounded-tile border border-line-default bg-surface-page p-4"
        >
          <h3 id={id} className="text-body font-semibold text-fg-primary">
            {T.title}
          </h3>
          <p className="text-caption text-fg-muted">{T.help}</p>
          <ul className="flex flex-col gap-1">
            {found.map((p) => (
              <li key={p.id} className="flex flex-wrap items-baseline gap-x-2">
                <a
                  href={`/catalogue/products/${p.id}`}
                  target="_blank"
                  rel="noopener"
                  className="font-medium text-fg-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                >
                  {p.title}
                  <span className="sr-only"> {T.newTab}</span>
                </a>
                <span className="text-caption text-fg-muted">
                  {[...(p.skus ?? []), statusLabel(p.status)].join(" · ")}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function statusLabel(status: string): string {
  if (status === "published") return PRODUCTS.status.active;
  return status === "draft" ? PRODUCTS.status.draft : PRODUCTS.status.other;
}
