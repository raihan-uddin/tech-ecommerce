"use client";

import { Alert, Button, ButtonLink, formatNumber, Input, Radio, Select } from "@technova/ui";
import { charCount } from "@technova/clients/content-rules";
import { useMutation, useQueries } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { NEW_PRODUCT, PRODUCT, SCREEN_STATES } from "../../lib/messages.ts";
import {
  CALL_FOR_PRICE,
  CREATE_PATH,
  createdPath,
  EMPTY,
  newProductBody,
  newProductErrors,
  skuInUse,
  type NewProduct,
  type NewProductErrors,
} from "../../lib/new-product.ts";
import { MAX_PRICE } from "../../lib/price.ts";
import { categoryOptions, DESCRIPTION_MAX, NAME_MAX, type Category } from "../../lib/product.ts";
import { ErrorState, LoadingState } from "../screen-state.tsx";
import { AlreadyInShop } from "./already-in-shop.tsx";
import { TextArea } from "./basics-card.tsx";

const T = NEW_PRODUCT;
const CARD =
  "flex flex-col gap-4 rounded-tile border border-line-default bg-surface-card p-6 shadow-card";
const BRANDS = "/admin/brands?limit=200";
const CATEGORIES = "/admin/product-categories?fields=id,name,parent_category_id&limit=1000";
const BACK = "/catalogue";

type Brand = { id: string; name: string };
type Created = { product: { id: string; variants?: { id: string }[] | null } };
/** Why nothing was created; `sku` is shown at the SKU field instead. */
type Failure = "no_channel" | "refused" | ApiError["state"];
/** The draft exists, but call for price is not on yet; without its variant only opening it helps. */
type Unfinished = { productId: string; variantId: string | null };

class NotCreated extends Error {
  readonly reason: Failure | "sku";
  constructor(reason: Failure | "sku") {
    super(reason);
    this.reason = reason;
  }
}

/**
 * Add a new product (issue 2318), in the card style of the product screen (B06): no frame draws
 * it. One request creates it; with call for price a second one switches that on. What was typed
 * stays until the product exists.
 */
export function NewProductForm() {
  const router = useRouter();
  const [brands, categories] = useQueries({
    queries: [
      { queryKey: ["brands", "all"], queryFn: () => adminFetch<{ brands: Brand[] }>(BRANDS) },
      {
        queryKey: ["categories"],
        queryFn: () => adminFetch<{ product_categories: Category[] }>(CATEGORIES),
      },
    ],
  });
  const [form, setForm] = useState<NewProduct>(EMPTY);
  const [errors, setErrors] = useState<NewProductErrors>({});
  const [unfinished, setUnfinished] = useState<Unfinished | null>(null);
  // "Already in the shop?" searches for the name or SKU typed last (issue 2368).
  const [lastTyped, setLastTyped] = useState<"title" | "sku">("title");
  // packages/ui's Select takes no ref: it is found by its id.
  const categoryId = useId();
  const fields = {
    title: useRef<HTMLInputElement>(null),
    sku: useRef<HTMLInputElement>(null),
    price: useRef<HTMLInputElement>(null),
    description: useRef<HTMLTextAreaElement>(null),
  };
  const categoryList = useMemo(
    () =>
      categoryOptions(categories.data?.product_categories ?? []).map((c) => ({
        value: c.id,
        label: c.label,
      })),
    [categories.data],
  );
  const brandList = useMemo(
    () =>
      [...(brands.data?.brands ?? [])]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((b) => ({ value: b.id, label: b.name })),
    [brands.data],
  );

  const create = useMutation({
    mutationFn: async (sent: NewProduct) => {
      const taken = () => skuInUse(sent.sku, (path) => adminFetch(path));
      if (await taken()) throw new NotCreated("sku");
      const { sales_channel_id } = await adminFetch<{ sales_channel_id: string | null }>(
        "/admin/shop-channel",
      );
      if (!sales_channel_id) throw new NotCreated("no_channel");
      let created: Created;
      try {
        created = await adminFetch<Created>(CREATE_PATH, {
          method: "POST",
          body: newProductBody(sent, sales_channel_id),
        });
      } catch (err) {
        // The API's own words are never shown: a refusal is the SKU when the search now finds
        // it (another person was quicker), else most likely the name's address.
        if (err instanceof ApiError && err.status === 400) {
          throw new NotCreated((await taken().catch(() => false)) ? "sku" : "refused");
        }
        throw err;
      }
      const productId = created.product.id;
      const variantId = created.product.variants?.[0]?.id ?? null;
      if (sent.callForPrice) {
        await switchOnCallForPrice({ productId, variantId });
        return;
      }
      router.push(createdPath(productId));
    },
    onError: (err) => {
      if (err instanceof NotCreated && err.reason === "sku") {
        setErrors((e) => ({ ...e, sku: "taken" }));
        fields.sku.current?.focus();
      }
    },
  });

  const finish = useMutation({ mutationFn: (left: Unfinished) => switchOnCallForPrice(left) });

  async function switchOnCallForPrice(left: Unfinished) {
    if (!left.variantId) {
      setUnfinished(left);
      return;
    }
    try {
      await adminFetch(`/admin/variants/${left.variantId}/pricing`, {
        method: "POST",
        body: CALL_FOR_PRICE,
      });
    } catch (err) {
      setUnfinished(left);
      throw err;
    }
    router.push(createdPath(left.productId));
  }

  function change<K extends keyof NewProduct>(field: K, value: NewProduct[K]) {
    setForm((f) => ({ ...f, [field]: value }));
    if (field === "title" || field === "sku") setLastTyped(field);
    if (field in errors) setErrors((e) => ({ ...e, [field]: undefined }));
    if (create.isError) create.reset();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (create.isPending || create.isSuccess) return;
    const found = newProductErrors(form);
    setErrors(found);
    const first = (["title", "sku", "categoryId", "price", "description"] as const).find(
      (f) => found[f],
    );
    if (first) {
      if (first === "categoryId") document.getElementById(categoryId)?.focus();
      else fields[first].current?.focus();
      return;
    }
    create.mutate(form);
  }

  if (brands.isPending || categories.isPending) {
    return (
      <Page>
        <LoadingState />
      </Page>
    );
  }
  if (brands.isError || categories.isError) {
    const error = brands.error ?? categories.error;
    return (
      <Page>
        <ErrorState
          state={error instanceof ApiError ? error.state : "error"}
          onRetry={() => {
            void brands.refetch();
            void categories.refetch();
          }}
        />
      </Page>
    );
  }

  if (unfinished) {
    return (
      <Page>
        <Alert
          variant="warning"
          live
          title={T.unfinished.title}
          action={
            <div className="flex flex-wrap gap-2">
              {unfinished.variantId ? (
                <Button
                  variant="secondary"
                  loading={finish.isPending}
                  onClick={() => finish.mutate(unfinished)}
                >
                  {T.unfinished.retry}
                </Button>
              ) : null}
              <ButtonLink href={createdPath(unfinished.productId)} variant="ghost">
                {T.unfinished.open}
              </ButtonLink>
            </div>
          }
        >
          <p>{unfinished.variantId ? T.unfinished.body : T.unfinished.noVariant}</p>
          {finish.isError ? <p>{failureOf(finish.error)?.body}</p> : null}
        </Alert>
      </Page>
    );
  }

  const failure = failureOf(create.error);
  const errorText = (field: keyof NewProductErrors) => {
    const e = errors[field];
    if (!e) return undefined;
    if (e === "too_long") {
      return PRODUCT.tooLong(field === "description" ? DESCRIPTION_MAX : NAME_MAX);
    }
    if (field === "title") return T.nameRequired;
    if (field === "sku") return e === "taken" ? T.skuTaken : T.skuRequired;
    if (field === "categoryId") return T.categoryRequired;
    if (field === "price") {
      if (e === "too_high") return T.priceTooHigh(formatNumber(MAX_PRICE));
      return e === "not_whole" ? T.priceNotWhole : T.priceRequired;
    }
    return undefined;
  };
  const busy = create.isPending || create.isSuccess;

  return (
    <Page>
      <p className="text-body text-fg-secondary">{T.intro}</p>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        <Section title={T.details}>
          <Input
            label={T.name}
            ref={fields.title}
            value={form.title}
            required
            autoComplete="off"
            onChange={(e) => change("title", e.target.value)}
            error={errorText("title")}
            helper={`${T.nameHelp} ${PRODUCT.count(charCount(form.title), NAME_MAX)}`}
          />
          <div className="grid gap-4 md:grid-cols-2">
            <Input
              label={T.sku}
              ref={fields.sku}
              value={form.sku}
              required
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => change("sku", e.target.value)}
              error={errorText("sku")}
              helper={T.skuHelp}
            />
            <Select
              label={T.brand}
              value={form.brandId}
              onChange={(e) => change("brandId", e.target.value)}
              placeholder={T.noBrand}
              options={brandList}
            />
          </div>
          <AlreadyInShop typed={form[lastTyped]} />
          <Select
            label={T.category}
            id={categoryId}
            value={form.categoryId}
            required
            onChange={(e) => change("categoryId", e.target.value)}
            placeholder={T.choose}
            options={categoryList}
            error={errorText("categoryId")}
            helper={categoryList.length ? T.categoryHelp : T.noCategories}
          />
          <TextArea
            label={T.description}
            ref={fields.description}
            value={form.description}
            disabled={false}
            onChange={(v) => change("description", v)}
            helper={`${PRODUCT.basics.descriptionHelp} ${PRODUCT.count(charCount(form.description), DESCRIPTION_MAX)}`}
            error={errorText("description")}
          />
        </Section>
        <Section title={T.priceTitle}>
          <PriceKind value={form.callForPrice} onChange={(v) => change("callForPrice", v)} />
          {form.callForPrice ? null : (
            <Input
              label={T.price}
              ref={fields.price}
              value={form.price}
              required
              inputMode="numeric"
              autoComplete="off"
              onChange={(e) => change("price", e.target.value)}
              error={errorText("price")}
              helper={T.priceHelp}
              className="md:max-w-xs"
            />
          )}
        </Section>
        {failure ? (
          <Alert variant="error" live title={failure.title}>
            {failure.body}
          </Alert>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" loading={busy}>
            {busy ? T.creating : T.create}
          </Button>
          <ButtonLink href={BACK} variant="ghost">
            {T.cancel}
          </ButtonLink>
        </div>
      </form>
    </Page>
  );
}

/** The sentence for a create that failed; null for none, or one the SKU field shows. */
function failureOf(error: Error | null): { title: string; body: string } | null {
  if (!error) return null;
  if (error instanceof NotCreated) {
    if (error.reason === "sku") return null;
    if (error.reason === "no_channel") return T.noChannel;
    if (error.reason === "refused") return T.refused;
  }
  const state = error instanceof ApiError ? error.state : "error";
  if (state === "session") return null;
  return SCREEN_STATES[state];
}

function PriceKind({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  const id = useId();
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-2 text-body font-medium text-fg-primary">{T.priceKind}</legend>
      {([false, true] as const).map((call) => (
        <div key={String(call)} className="flex flex-col gap-0.5">
          <Radio
            name={`${id}-kind`}
            checked={value === call}
            onChange={() => onChange(call)}
            label={call ? T.callForPrice : T.withPrice}
            aria-describedby={`${id}-${call}`}
          />
          <p id={`${id}-${call}`} className="pl-7 text-caption text-fg-muted">
            {call ? T.callForPriceHelp : T.withPriceHelp}
          </p>
        </div>
      ))}
    </fieldset>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={CARD}>
      <h2 id={id} className="text-h3 text-fg-primary">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Page({ children }: { children: ReactNode }) {
  return (
    <main className="flex max-w-3xl flex-col gap-4">
      <header className="flex flex-col gap-2">
        <ButtonLink href={BACK} variant="ghost" className="self-start">
          {T.back}
        </ButtonLink>
        <h1 className="text-h2 text-fg-primary">{T.pageTitle}</h1>
      </header>
      {children}
    </main>
  );
}
