"use client";

import { Checkbox, Input } from "@technova/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { PRODUCT } from "../../lib/messages.ts";
import { categoryOptions, matches, type Category } from "../../lib/product.ts";
import { QueryView } from "../screen-state.tsx";
import { Card } from "./card.tsx";
import { useProduct } from "./context.ts";

const T = PRODUCT.categories;
// The whole tree, to show each category under its parents.
const LIST = "/admin/product-categories?fields=id,name,parent_category_id&limit=1000";

/** The categories, several allowed, saved as `categories` on the core product route. */
export function CategoriesCard() {
  const { product, rights, save } = useProduct();
  const [saved, setSaved] = useState<string[]>(() => (product.categories ?? []).map((c) => c.id));
  const [chosen, setChosen] = useState<string[]>(saved);
  const [search, setSearch] = useState("");
  const categories = useQuery({
    queryKey: ["categories"],
    queryFn: () => adminFetch<{ product_categories: Category[] }>(LIST),
    enabled: rights.edit,
  });
  const options = useMemo(
    () => categoryOptions(categories.data?.product_categories ?? []),
    [categories.data],
  );
  const mutation = useMutation({
    mutationFn: async () => {
      await save({ categories: chosen.map((id) => ({ id })) });
      setSaved(chosen);
    },
  });
  const changed = chosen.length !== saved.length || chosen.some((id) => !saved.includes(id));

  function toggle(id: string, on: boolean) {
    setChosen((c) => (on ? [...c, id] : c.filter((x) => x !== id)));
    if (mutation.isSuccess || mutation.isError) mutation.reset();
  }

  return (
    <Card
      title={T.title}
      save={{ ...mutation, saved: mutation.isSuccess }}
      onSave={rights.edit ? () => changed && mutation.mutate() : undefined}
    >
      {rights.edit ? (
        <>
          <p className="text-body-sm text-fg-secondary">
            {T.help} {T.chosen(chosen.length)}
          </p>
          <Input
            type="search"
            label={T.search}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <QueryView query={categories}>
            {() => {
              const shown = options.filter((o) => matches(o.label, search));
              // Rows keep their height in the scrolling list (shrink-0): from md a choice has no
              // min height, so 40 categories squashed into 288 px (review of #2374); 24 px rows.
              return (
                <fieldset className="flex max-h-72 flex-col gap-1 overflow-y-auto *:shrink-0">
                  <legend className="sr-only">{T.title}</legend>
                  {shown.map((o) => (
                    <Checkbox
                      className="py-0.5"
                      key={o.id}
                      checked={chosen.includes(o.id)}
                      onChange={(e) => toggle(o.id, e.target.checked)}
                      label={o.label}
                    />
                  ))}
                  {shown.length === 0 ? (
                    <p className="text-body-sm text-fg-muted">{T.noMatch}</p>
                  ) : null}
                </fieldset>
              );
            }}
          </QueryView>
        </>
      ) : (product.categories ?? []).length ? (
        <ul className="flex flex-col gap-1 text-body text-fg-primary">
          {(product.categories ?? []).map((c) => (
            <li key={c.id}>{c.name}</li>
          ))}
        </ul>
      ) : (
        <p className="text-body text-fg-muted">{T.none}</p>
      )}
    </Card>
  );
}
