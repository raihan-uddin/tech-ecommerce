"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { Alert, Button } from "@technova/ui";
import { useDeferredValue, useMemo, useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { PRODUCT, SCREEN_STATES } from "../../lib/messages.ts";
import { firstWord, nameInTitle } from "../../lib/product.ts";
import { Combobox, type ComboOption } from "../ui/index.ts";
import { Card } from "./card.tsx";
import { useProduct } from "./context.ts";

const T = PRODUCT.brand;
type Brand = { id: string; name: string };
type Answer = { brands: Brand[]; count: number };
const LIMIT = 50;
const list = (q: string) =>
  adminFetch<Answer>(`/admin/brands?limit=${LIMIT}${q ? `&q=${encodeURIComponent(q)}` : ""}`);

/**
 * The brand as a type-ahead picker (B · Modern), saved as `additional_data.brand_id` as the Medusa
 * admin's brand widget does. The brand named in the product's name is suggested first; the list
 * is searched on the server, so a shop with many brands finds them all.
 */
export function BrandCard() {
  const { product, rights, save } = useProduct();
  const [saved, setSaved] = useState<Brand | null>(product.brand ?? null);
  const [value, setValue] = useState<Brand | null>(saved);
  const [typed, setTyped] = useState("");
  const q = useDeferredValue(typed.trim());
  const brands = useQuery({
    queryKey: ["brands", q],
    queryFn: () => list(q),
    enabled: rights.edit,
  });
  // Most names start with the brand ("Acme Vision Dome …"): search by that word for the suggestion.
  const lead = firstWord(product.title);
  const named = useQuery({
    queryKey: ["brands", lead],
    queryFn: () => list(lead),
    enabled: rights.edit && lead !== "",
  });
  const suggested = useMemo(
    () => (named.data?.brands ?? []).filter((b) => nameInTitle(b.name, product.title)),
    [named.data, product.title],
  );
  const known = useMemo(() => {
    const all = new Map<string, Brand>();
    for (const b of [...(value ? [value] : []), ...suggested, ...(brands.data?.brands ?? [])]) {
      all.set(b.id, b);
    }
    return all;
  }, [value, suggested, brands.data]);
  const options: ComboOption[] = [...known.values()].map((b) => ({ value: b.id, label: b.name }));
  const more = brands.data !== undefined && brands.data.count > brands.data.brands.length;

  const mutation = useMutation({
    mutationFn: async () => {
      await save({ additional_data: { brand_id: value?.id ?? null } });
      setSaved(value);
    },
  });

  function pick(id: string | null) {
    setValue(id ? (known.get(id) ?? null) : null);
    if (mutation.isSuccess || mutation.isError) mutation.reset();
  }

  const dirty = value?.id !== saved?.id;
  return (
    <Card
      title={T.title}
      save={{ ...mutation, saved: mutation.isSuccess }}
      dirty={dirty}
      onSave={rights.edit ? () => dirty && mutation.mutate() : undefined}
    >
      {rights.edit ? (
        <Combobox
          label={T.search}
          hideLabel
          placeholder={T.placeholder}
          options={options}
          value={value?.id ?? null}
          onChange={pick}
          onQuery={setTyped}
          recentKey="product-brand"
          suggested={suggested.map((b) => b.id)}
          noMatch={brands.isError ? T.loadError : T.noMatch}
          helper={more ? T.more : undefined}
        />
      ) : (
        <p className="text-body text-fg-primary">{saved?.name ?? T.none}</p>
      )}
      {/* The list could not be read: say so under the picker, with a way to try again. */}
      {rights.edit && brands.isError && !brands.isFetching ? (
        <Alert
          variant="error"
          live
          action={
            <Button variant="secondary" onClick={() => void brands.refetch()}>
              {SCREEN_STATES.error.action}
            </Button>
          }
        >
          {T.loadError}
        </Alert>
      ) : null}
    </Card>
  );
}
