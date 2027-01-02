"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useDeferredValue, useMemo, useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { brandListPath, brandOptions, type Brand } from "../../lib/products-list.ts";
import { PRODUCTS } from "../../lib/messages.ts";
import { Combobox } from "../ui/index.ts";

/**
 * The brands a brand picker offers (issue 2339): searched on the server for what is typed
 * (`setTyped`, the Combobox's `onQuery`), so a shop with more brands than one page finds them all;
 * the chosen brand is read by its id when that page does not hold it, so its name always shows.
 * `more`: the server holds more than it sent. `searching`: the answer for the typed text is not in
 * yet (the Combobox's `loading`).
 */
export function useBrandSearch(value: string) {
  const [typed, setTyped] = useState("");
  const q = useDeferredValue(typed.trim());
  const list = useQuery({
    queryKey: ["brands", q],
    queryFn: () => adminFetch<{ brands: Brand[]; count: number }>(brandListPath(q)),
    // The last answer stays while the next search loads, instead of "No match" meanwhile.
    placeholderData: keepPreviousData,
  });
  const listed = list.data?.brands ?? [];
  const chosen = useQuery({
    queryKey: ["brand", value],
    queryFn: () => adminFetch<{ brand: Brand }>(`/admin/brands/${value}`),
    // Not needed when the page of brands already has it.
    enabled: !!value && !listed.some((b) => b.id === value),
    staleTime: Infinity,
  });
  const options = useMemo(() => brandOptions(listed, chosen.data?.brand), [listed, chosen.data]);
  const more = list.data !== undefined && list.data.count > list.data.brands.length;
  // The answer for exactly what is typed is not in yet (typing, or the last answer is shown).
  // Offline the search waits for the network (`paused`): not "searching" then, so "Create …" stays
  // offered and the add itself says it could not reach the server (the server refuses a name
  // that is taken).
  const wanted = typed.trim();
  const answered = list.isSuccess && !list.isPlaceholderData;
  const searching =
    wanted !== "" &&
    !list.isError &&
    !(q === wanted && (answered || list.fetchStatus === "paused"));
  return { options, more, searching, isError: list.isError, setTyped };
}

/**
 * The Brand filter of a product list (issue 2339), on `useBrandSearch`: a shared `?brand=` link
 * shows the brand's name too. For any list that filters by brand.
 */
export function BrandFilter({
  value,
  onChange,
  recentKey,
}: {
  /** The chosen brand's id, or "" for all brands. */
  value: string;
  onChange: (id: string) => void;
  recentKey?: string;
}) {
  const T = PRODUCTS.filters;
  const search = useBrandSearch(value);
  return (
    <Combobox
      label={T.brand}
      placeholder={T.brandPlaceholder}
      options={search.options}
      value={value || null}
      onChange={(id) => id !== value && onChange(id ?? "")}
      onQuery={search.setTyped}
      recentKey={recentKey}
      noMatch={search.isError ? T.brandLoadError : undefined}
      more={search.more ? T.brandMore : undefined}
      loading={search.searching}
    />
  );
}
