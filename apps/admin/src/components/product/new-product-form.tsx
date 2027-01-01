"use client";

import { Alert, formatNumber, Radio, cx } from "@technova/ui";
import { charCount } from "@technova/clients/content-rules";
import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useId, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { NEW_PRODUCT, PRODUCT, SCREEN_STATES } from "../../lib/messages.ts";
import {
  brandsNamedIn,
  CALL_FOR_PRICE,
  categoriesNamedIn,
  CREATE_PATH,
  createdPath,
  EMPTY,
  handleFrom,
  newProductBody,
  newProductErrors,
  skuInUse,
  type NewProduct,
  type NewProductErrors,
} from "../../lib/new-product.ts";
import { MAX_PRICE } from "../../lib/price.ts";
import { categoryOptions, DESCRIPTION_MAX, NAME_MAX, type Category } from "../../lib/product.ts";
import { ErrorState, LoadingState } from "../screen-state.tsx";
import {
  Card,
  Combobox,
  PageHeader,
  Textarea,
  TextField,
  pillClass,
  useToast,
} from "../ui/index.ts";
import { AlreadyInShop } from "./already-in-shop.tsx";

const T = NEW_PRODUCT;
const BRANDS = "/admin/brands?limit=200";
const CATEGORIES = "/admin/product-categories?fields=id,name,parent_category_id&limit=1000";
const BACK = "/catalogue";
const BRANDS_KEY = ["brands", "all"];
const CATEGORIES_KEY = ["categories"];

type Brand = { id: string; name: string };
type Created = { product: { id: string; variants?: { id: string }[] | null } };
/** Why nothing was created; `sku` is shown at the SKU field instead. */
type Failure = "no_channel" | "refused" | ApiError["state"];
/** The draft exists, but call for price is not on yet; without its variant only opening it helps. */
type Unfinished = { productId: string; variantId: string | null };
type Field = "title" | "sku" | "categoryId" | "price" | "description";

class NotCreated extends Error {
  readonly reason: Failure | "sku";
  constructor(reason: Failure | "sku") {
    super(reason);
    this.reason = reason;
  }
}

/** Focus a field after a failed check; each field's box carries `data-field`. */
function focusField(field: Field) {
  document
    .querySelector<HTMLElement>(`[data-field="${field}"]`)
    ?.querySelector<HTMLElement>("input, textarea")
    ?.focus();
}

/**
 * Add a new product (issue 2318), in B06's card style (issue 2360, slice 4): the name, SKU,
 * brand and category with pickers that suggest from the name and can add a missing brand or
 * category, the page address made from the name, and the price. One request creates it; with call
 * for price a second one switches that on. What was typed stays until the product exists. The
 * server checks every right: adding a brand or a category needs `catalogue.edit`, which this page
 * needs anyway.
 */
export function NewProductForm() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const toast = useToast();
  const formId = useId();
  const [brands, categories] = useQueries({
    queries: [
      { queryKey: BRANDS_KEY, queryFn: () => adminFetch<{ brands: Brand[] }>(BRANDS) },
      {
        queryKey: CATEGORIES_KEY,
        queryFn: () => adminFetch<{ product_categories: Category[] }>(CATEGORIES),
      },
    ],
  });
  const [form, setForm] = useState<NewProduct>(EMPTY);
  const [errors, setErrors] = useState<NewProductErrors>({});
  const [unfinished, setUnfinished] = useState<Unfinished | null>(null);
  // "Already in the shop?" searches for the name or SKU typed last (issue 2368).
  const [lastTyped, setLastTyped] = useState<"title" | "sku">("title");
  const categoryList = useMemo(
    () =>
      categoryOptions(categories.data?.product_categories ?? []).map((c) => ({
        id: c.id,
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
        // it (another person was quicker), else most likely the page address.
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
        focusField("sku");
      }
    },
  });

  const finish = useMutation({ mutationFn: (left: Unfinished) => switchOnCallForPrice(left) });

  // A brand or category that is not in the list yet, added from its picker.
  const addBrand = useMutation({
    mutationFn: (name: string) =>
      adminFetch<{ brand: Brand }>("/admin/brands", { method: "POST", body: { name } }),
    onSuccess: ({ brand }) => {
      queryClient.setQueryData<{ brands: Brand[] }>(BRANDS_KEY, (old) => ({
        brands: [...(old?.brands ?? []), brand],
      }));
      change("brandId", brand.id);
      toast({ variant: "success", tone: "dark", message: T.brandCreated(brand.name) });
    },
    onError: () => toast({ variant: "error", message: T.addFailed }),
  });
  const addCategory = useMutation({
    mutationFn: (name: string) =>
      adminFetch<{ product_category: Category }>("/admin/product-categories", {
        method: "POST",
        body: { name },
      }),
    onSuccess: ({ product_category: made }) => {
      queryClient.setQueryData<{ product_categories: Category[] }>(CATEGORIES_KEY, (old) => ({
        product_categories: [
          ...(old?.product_categories ?? []),
          { id: made.id, name: made.name, parent_category_id: made.parent_category_id ?? null },
        ],
      }));
      change("categoryId", made.id);
      toast({ variant: "success", tone: "dark", message: T.categoryCreated(made.name) });
    },
    onError: () => toast({ variant: "error", message: T.addFailed }),
  });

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
      focusField(first);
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
                <button
                  type="button"
                  className={pillClass("secondary")}
                  disabled={finish.isPending}
                  onClick={() => finish.mutate(unfinished)}
                >
                  {T.unfinished.retry}
                </button>
              ) : null}
              <a href={createdPath(unfinished.productId)} className={pillClass("ghost")}>
                {T.unfinished.open}
              </a>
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
  const madeHandle = handleFrom(form.title);

  return (
    <Page
      actions={
        <>
          <a href={BACK} className={pillClass("secondary")}>
            {T.cancel}
          </a>
          <button
            type="submit"
            form={formId}
            className={pillClass("primary")}
            disabled={busy}
            aria-busy={busy || undefined}
          >
            {busy ? T.creating : T.create}
          </button>
        </>
      }
    >
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_--spacing(90)]">
        <form
          id={formId}
          noValidate
          onSubmit={submit}
          className="flex min-w-0 flex-col gap-4 md:gap-4.5"
        >
          <Card title={T.details}>
            <div data-field="title">
              <TextField
                label={T.name}
                value={form.title}
                required
                autoComplete="off"
                onValueChange={(v) => change("title", v)}
                error={errorText("title")}
                helper={`${T.nameHelp} ${PRODUCT.count(charCount(form.title), NAME_MAX)}`}
              />
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <div data-field="sku">
                <TextField
                  label={T.sku}
                  value={form.sku}
                  required
                  autoComplete="off"
                  spellCheck={false}
                  onValueChange={(v) => change("sku", v)}
                  error={errorText("sku")}
                  helper={T.skuHelp}
                />
              </div>
              <Combobox
                label={T.brand}
                placeholder={T.brandPlaceholder}
                helper={T.brandHelp}
                options={brandList}
                value={form.brandId || null}
                onChange={(id) => change("brandId", id ?? "")}
                suggested={brandsNamedIn(form.title, brands.data.brands)}
                recentKey="new-product-brand"
                onCreate={addBrand.isPending ? undefined : (name) => addBrand.mutate(name)}
              />
            </div>
            <div data-field="categoryId">
              <Combobox
                label={T.category}
                placeholder={T.categoryPlaceholder}
                options={categoryList}
                value={form.categoryId || null}
                onChange={(id) => change("categoryId", id ?? "")}
                suggested={categoriesNamedIn(form.title, categoryList)}
                recentKey="new-product-category"
                onCreate={addCategory.isPending ? undefined : (name) => addCategory.mutate(name)}
                error={errorText("categoryId")}
                helper={categoryList.length ? T.categoryHelp : T.noCategories}
              />
            </div>
            <div className="flex flex-col gap-2">
              <TextField
                label={T.handle}
                value={form.handle}
                autoComplete="off"
                spellCheck={false}
                placeholder={madeHandle || undefined}
                onValueChange={(v) => change("handle", v)}
                helper={T.handleHelp}
              />
              <button
                type="button"
                className={pillClass("ghost", "self-start")}
                disabled={!madeHandle || madeHandle === form.handle}
                onClick={() => change("handle", madeHandle)}
              >
                {T.makeFromName}
              </button>
            </div>
            <div data-field="description">
              <Textarea
                label={T.description}
                value={form.description}
                onValueChange={(v) => change("description", v)}
                helper={`${PRODUCT.basics.descriptionHelp} ${PRODUCT.count(charCount(form.description), DESCRIPTION_MAX)}`}
                error={errorText("description")}
              />
            </div>
          </Card>

          <Card title={T.priceTitle}>
            <PriceKind value={form.callForPrice} onChange={(v) => change("callForPrice", v)} />
            {form.callForPrice ? null : (
              <div data-field="price" className="md:max-w-xs">
                <TextField
                  label={T.price}
                  value={form.price}
                  required
                  inputMode="numeric"
                  autoComplete="off"
                  onValueChange={(v) => change("price", v)}
                  error={errorText("price")}
                  helper={T.priceHelp}
                />
              </div>
            )}
          </Card>

          {failure ? (
            <Alert variant="error" live title={failure.title}>
              {failure.body}
            </Alert>
          ) : null}
        </form>

        {/* Beside the form from lg (B06's side column), under it on phones. */}
        <aside className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-[calc(var(--admin-bar)+--spacing(4))]">
          <AlreadyInShop typed={form[lastTyped]} />
        </aside>
      </div>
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

/** The two ways to show a price, as B06's tiles: the chosen one is outlined. */
function PriceKind({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  const id = useId();
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-body-sm font-semibold text-fg-secondary">{T.priceKind}</legend>
      <div className="grid gap-2 md:grid-cols-2">
        {([false, true] as const).map((call) => (
          <div
            key={String(call)}
            className={cx(
              "flex flex-col gap-0.5 rounded-2xl border bg-surface-tile p-3.5",
              value === call ? "border-brand-primary" : "border-transparent",
            )}
          >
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
      </div>
    </fieldset>
  );
}

function Page({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <main className="flex flex-col gap-4 md:gap-4.5">
      <PageHeader
        back={{ href: BACK, label: T.back }}
        title={T.pageTitle}
        meta={T.intro}
        actions={actions}
      />
      {children}
    </main>
  );
}
