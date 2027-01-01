"use client";

import { Input, Radio } from "@technova/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useDeferredValue, useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { PRODUCT } from "../../lib/messages.ts";
import { QueryView } from "../screen-state.tsx";
import { Card } from "./card.tsx";
import { useProduct } from "./context.ts";

const T = PRODUCT.brand;
type Brand = { id: string; name: string };
const LIMIT = 50;

/** The brand, saved as `additional_data.brand_id` as the Medusa admin's brand widget does. */
export function BrandCard() {
  const { product, rights, save } = useProduct();
  const [saved, setSaved] = useState<Brand | null>(product.brand ?? null);
  const [value, setValue] = useState<Brand | null>(saved);
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const brands = useQuery({
    queryKey: ["brands", q],
    queryFn: () =>
      adminFetch<{ brands: Brand[]; count: number }>(
        `/admin/brands?limit=${LIMIT}${q ? `&q=${encodeURIComponent(q)}` : ""}`,
      ),
    enabled: rights.edit,
  });
  const mutation = useMutation({
    mutationFn: async () => {
      await save({ additional_data: { brand_id: value?.id ?? null } });
      setSaved(value);
    },
  });

  function pick(next: Brand | null) {
    setValue(next);
    if (mutation.isSuccess || mutation.isError) mutation.reset();
  }

  return (
    <Card
      title={T.title}
      save={{ ...mutation, saved: mutation.isSuccess }}
      onSave={rights.edit ? () => value?.id !== saved?.id && mutation.mutate() : undefined}
    >
      {rights.edit ? (
        <>
          <Input
            type="search"
            label={T.search}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {/* Rows keep their height in the scrolling list (shrink-0): from md a choice has no
              min height, so 40 brands squashed into 288 px (review of #2374); 24 px rows. */}
          <fieldset className="flex max-h-72 flex-col gap-1 overflow-y-auto *:shrink-0">
            <legend className="sr-only">{T.title}</legend>
            <Radio
              className="py-0.5"
              name="brand"
              checked={!value}
              onChange={() => pick(null)}
              label={T.none}
            />
            {value ? (
              <Radio
                className="py-0.5"
                name="brand"
                checked
                onChange={() => {}}
                label={value.name}
              />
            ) : null}
            <QueryView query={brands}>
              {(data) => {
                const others = data.brands.filter((b) => b.id !== value?.id);
                return (
                  <>
                    {others.map((b) => (
                      <Radio
                        className="py-0.5"
                        key={b.id}
                        name="brand"
                        checked={false}
                        onChange={() => pick(b)}
                        label={b.name}
                      />
                    ))}
                    {data.brands.length === 0 ? (
                      <p className="text-body-sm text-fg-muted">{T.noMatch}</p>
                    ) : data.count > data.brands.length ? (
                      <p className="text-body-sm text-fg-muted">{T.more}</p>
                    ) : null}
                  </>
                );
              }}
            </QueryView>
          </fieldset>
        </>
      ) : (
        <p className="text-body text-fg-primary">{saved?.name ?? T.none}</p>
      )}
    </Card>
  );
}
