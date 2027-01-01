"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { PRODUCT } from "../../lib/messages.ts";
import {
  categoryOptions,
  productPath,
  SECTION,
  suggestedCategories,
  type Category,
  type Product,
} from "../../lib/product.ts";
import { Combobox } from "../ui/index.ts";
import { QueryView } from "../screen-state.tsx";
import { Card } from "./card.tsx";
import { useProduct } from "./context.ts";

const T = PRODUCT.categories;
// The whole tree, to show each category under its parents.
const LIST = "/admin/product-categories?fields=id,name,parent_category_id&limit=1000";

const sameSet = (a: string[], b: string[]) =>
  a.length === b.length && a.every((id) => b.includes(id));

/**
 * The categories as a multi picker with chips ("Parent › Child"), several allowed, saved as
 * `categories` on the core product route. Categories named in the product's name are suggested.
 */
export function CategoriesCard() {
  const { product, rights, save } = useProduct();
  const [saved, setSaved] = useState<string[]>(() => (product.categories ?? []).map((c) => c.id));
  const [chosen, setChosen] = useState<string[]>(saved);
  const categories = useQuery({
    queryKey: ["categories"],
    queryFn: () => adminFetch<{ product_categories: Category[] }>(LIST),
    enabled: rights.edit,
  });
  const options = useMemo(
    () =>
      categoryOptions(categories.data?.product_categories ?? []).map((o) => ({
        value: o.id,
        label: o.label,
      })),
    [categories.data],
  );
  const suggested = useMemo(
    () =>
      suggestedCategories(
        product.title,
        options.map((o) => ({ id: o.value, label: o.label })),
      ),
    [product.title, options],
  );
  const mutation = useMutation({
    mutationFn: async () => {
      await save(async (now) => {
        // The list replaces every category: one this card has not shown would be removed. Asked of
        // the API, as Medusa leaves `updated_at` alone when only the categories change.
        const { product: current } = await adminFetch<{ product: Product }>(
          productPath(product.id, "id,updated_at,categories.id"),
        );
        const there = (current.categories ?? []).map((c) => c.id);
        if (current.updated_at !== now || !sameSet(there, saved)) throw new ApiError(409);
        return { categories: chosen.map((id) => ({ id })) };
      });
      setSaved(chosen);
    },
  });
  const changed = !sameSet(chosen, saved);

  function pick(next: string[]) {
    setChosen(next);
    if (mutation.isSuccess || mutation.isError) mutation.reset();
  }

  return (
    <Card
      id={SECTION.categories}
      title={T.title}
      save={{ ...mutation, saved: mutation.isSuccess }}
      dirty={changed}
      onSave={rights.edit ? () => changed && mutation.mutate() : undefined}
    >
      {rights.edit ? (
        <QueryView query={categories}>
          {() => (
            <Combobox
              multiple
              label={T.search}
              hideLabel
              placeholder={chosen.length ? T.addMore : T.placeholder}
              options={options}
              value={chosen}
              onChange={pick}
              recentKey="product-categories"
              suggested={suggested}
              noMatch={T.noMatch}
              helper={T.help}
            />
          )}
        </QueryView>
      ) : (product.categories ?? []).length ? (
        <ul className="flex flex-wrap gap-1.5">
          {(product.categories ?? []).map((c) => (
            <li
              key={c.id}
              className="rounded-full bg-brand-primary-soft px-2.5 py-0.5 text-body-sm text-fg-primary"
            >
              {c.name}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-body text-fg-muted">{T.none}</p>
      )}
    </Card>
  );
}
