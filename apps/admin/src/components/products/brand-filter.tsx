"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useDeferredValue, useMemo, useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { brandListPath, brandOptions, type Brand } from "../../lib/products-list.ts";
import { PRODUCTS } from "../../lib/messages.ts";
import { Combobox } from "../ui/index.ts";

/**
 * The Brand filter of a product list (issue 2339): the brands are searched on the server as staff
 * type, so a shop with more brands than one page finds them all; the chosen brand's name is read
 * by its id, so a shared `?brand=` link shows it too. For any list that filters by brand.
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
  return (
    <Combobox
      label={T.brand}
      placeholder={T.brandPlaceholder}
      options={options}
      value={value || null}
      onChange={(id) => id !== value && onChange(id ?? "")}
      onQuery={setTyped}
      recentKey={recentKey}
      noMatch={list.isError ? T.brandLoadError : undefined}
      more={more ? T.brandMore : undefined}
    />
  );
}
