"use client";

import { Alert, formatNumber, Modal, Radio, cx } from "@technova/ui";
import { charCount } from "@technova/clients/content-rules";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
  isStarted,
  newProductBody,
  newProductErrors,
  skuInUse,
  type NewProduct,
  type NewProductErrors,
} from "../../lib/new-product.ts";
import { MAX_PRICE } from "../../lib/price.ts";
import {
  categoryOptions,
  DESCRIPTION_MAX,
  firstWord,
  NAME_MAX,
  type Category,
} from "../../lib/product.ts";
import { brandListPath } from "../../lib/products-list.ts";
import { useBrandSearch } from "../products/brand-filter.tsx";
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
import { useLeaveWarning } from "./use-leave-warning.ts";

const T = NEW_PRODUCT;
const CATEGORIES = "/admin/product-categories?fields=id,name,parent_category_id&limit=1000";
const BACK = "/catalogue";
const CATEGORIES_KEY = ["categories"];
/** The products list's keys for the same lists (its filters): refreshed after an add. */
const LIST_KEYS = [["brands"], ["product-categories"]];
const HANDLE_TAKEN = /\bhandle: .*already exists/i;

type Brand = { id: string; name: string };
type Created = { product: { id: string; variants?: { id: string }[] | null } };
/** Why nothing was created; `sku` is shown at the SKU field instead. */
type Failure = "no_channel" | "refused" | ApiError["state"];
/** The draft exists, but call for price is not on yet; without its variant only opening it helps. */
type Unfinished = { productId: string; variantId: string | null };
type Field = "title" | "sku" | "brandId" | "categoryId" | "price" | "description" | "handle";

class NotCreated extends Error {
  readonly reason: Failure | "sku" | "handle";
  constructor(reason: Failure | "sku" | "handle") {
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
  const categories = useQuery({
    queryKey: CATEGORIES_KEY,
    queryFn: () => adminFetch<{ product_categories: Category[] }>(CATEGORIES),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const [form, setForm] = useState<NewProduct>(EMPTY);
  // The brands are searched on the server as staff type (issue 2339), as on the lists.
  const brandSearch = useBrandSearch(form.brandId);
  // Suggested: the brands named in the name. Most names start with the brand ("Acme Vision Dome
  // …"), so the server is asked for that word, as the product's Brand card does.
  const lead = firstWord(form.title);
  const named = useQuery({
    queryKey: ["brands", lead],
    queryFn: () => adminFetch<{ brands: Brand[]; count: number }>(brandListPath(lead)),
    enabled: lead !== "",
  });
  const [errors, setErrors] = useState<NewProductErrors>({});
  const [unfinished, setUnfinished] = useState<Unfinished | null>(null);
  // "Already in the shop?" searches for the name or SKU typed last (issue 2368).
  const [lastTyped, setLastTyped] = useState<"title" | "sku">("title");
  const categoryList = useMemo(() => {
    const all = categories.data?.product_categories ?? [];
    const names = new Map(all.map((c) => [c.id, c.name]));
    // `name`: "Dome" is a category even when it is listed as "Cameras › Dome" (no second one).
    return categoryOptions(all).map((c) => ({
      id: c.id,
      value: c.id,
      label: c.label,
      name: names.get(c.id),
    }));
  }, [categories.data]);
  // A brand is live at once: it is added only after "Add the brand …?" (a typo + Enter is not).
  const [newBrand, setNewBrand] = useState<string | null>(null);
  const suggestedBrands = useMemo(
    () => brandsNamedIn(form.title, named.data?.brands ?? []),
    [form.title, named.data],
  );
  // What was found for the typed text, and the suggested brands, so the picker can name them.
  const brandList = useMemo(() => {
    const seen = new Set(brandSearch.options.map((o) => o.value));
    const extra = (named.data?.brands ?? [])
      .filter((b) => suggestedBrands.includes(b.id) && !seen.has(b.id))
      .map((b) => ({ value: b.id, label: b.name }));
    return [...brandSearch.options, ...extra];
  }, [brandSearch.options, named.data, suggestedBrands]);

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
        // The API's own words are never shown, only read: Medusa answers a taken page address
        // with 400 invalid_data "Product with handle: x, already exists." (backend
        // integration-tests/http/new-product.spec.ts). Else a refusal is the SKU when the search
        // now finds it (another person was quicker).
        if (err instanceof ApiError && (err.status === 400 || err.status === 422)) {
          if (err.detail && HANDLE_TAKEN.test(err.detail)) throw new NotCreated("handle");
          if (await taken().catch(() => false)) throw new NotCreated("sku");
          throw new NotCreated("refused");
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
      if (err instanceof NotCreated && (err.reason === "sku" || err.reason === "handle")) {
        const field = err.reason;
        setErrors((e) => ({ ...e, [field]: "taken" }));
        focusField(field);
      }
    },
  });

  const finish = useMutation({ mutationFn: (left: Unfinished) => switchOnCallForPrice(left) });

  // A brand or category that is not in the list yet, added from its picker.
  const addBrand = useMutation({
    mutationFn: (name: string) =>
      adminFetch<{ brand: Brand }>("/admin/brands", { method: "POST", body: { name } }),
    onSuccess: ({ brand }) => {
      // Named at once in the picker; every brand search is read again.
      queryClient.setQueryData(["brand", brand.id], { brand });
      void queryClient.invalidateQueries({ queryKey: LIST_KEYS[0] });
      change("brandId", brand.id);
      toast({ variant: "success", tone: "dark", message: T.brandCreated(brand.name) });
    },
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
      void queryClient.invalidateQueries({ queryKey: LIST_KEYS[1], exact: true });
      change("categoryId", made.id);
      toast({ variant: "success", tone: "dark", message: T.categoryCreated(made.name) });
    },
  });
  // Creating waits for a brand or category still being added: it would be saved without it.
  const adding = addBrand.isPending || addCategory.isPending;
  // Typed but not created yet: leaving asks first (issue 2400). Once the draft exists (opening it,
  // or "Finish this product") nothing typed is lost.
  useLeaveWarning(isStarted(form) && !create.isPending && !create.isSuccess && unfinished === null);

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
    // A new name makes a new address: "taken" was about the old one.
    if (field === "title" && errors.handle) setErrors((e) => ({ ...e, handle: undefined }));
    if (create.isError) create.reset();
    if (field === "brandId" && addBrand.isError) addBrand.reset();
    if (field === "categoryId" && addCategory.isError) addCategory.reset();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (create.isPending || create.isSuccess || adding) return;
    const found = newProductErrors(form);
    setErrors(found);
    // A brand or category that could not be added is still named in its box, while the form holds
    // the choice from before: never create with that one. Its box already says what went wrong.
    const wrong = {
      ...found,
      brandId: addBrand.isError,
      categoryId: found.categoryId || addCategory.isError,
    };
    const first = (
      ["title", "sku", "brandId", "categoryId", "handle", "price", "description"] as const
    ).find((f) => wrong[f]);
    if (first) {
      focusField(first);
      return;
    }
    create.mutate(form);
  }

  if (categories.isPending) {
    return (
      <Page>
        <LoadingState />
      </Page>
    );
  }
  // Only without a list at all: a later read that fails keeps the list, and the form as typed.
  if (categories.isLoadingError) {
    const error = categories.error;
    return (
      <Page>
        <ErrorState
          state={error instanceof ApiError ? error.state : "error"}
          onRetry={() => void categories.refetch()}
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
  const madeHandle = handleFrom(form.title);
  const errorText = (field: keyof NewProductErrors) => {
    const e = errors[field];
    if (!e) return undefined;
    if (e === "too_long") {
      return PRODUCT.tooLong(field === "description" ? DESCRIPTION_MAX : NAME_MAX);
    }
    if (field === "title") return T.nameRequired;
    if (field === "sku") return e === "taken" ? T.skuTaken : T.skuRequired;
    if (field === "categoryId") return T.categoryRequired;
    if (field === "handle") {
      if (e === "bad") return T.handleBad;
      return form.handle.trim() ? T.handleTaken : T.handleTakenMade(madeHandle);
    }
    if (field === "price") {
      if (e === "too_high") return T.priceTooHigh(formatNumber(MAX_PRICE));
      return e === "not_whole" ? T.priceNotWhole : T.priceRequired;
    }
    return undefined;
  };
  const creating = create.isPending || create.isSuccess;
  const busy = creating || adding;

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
            {creating ? T.creating : T.create}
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
              <div data-field="brandId">
                <Combobox
                  label={T.brand}
                  placeholder={T.brandPlaceholder}
                  helper={T.brandHelp}
                  options={brandList}
                  value={form.brandId || null}
                  onChange={(id) => change("brandId", id ?? "")}
                  suggested={suggestedBrands}
                  recentKey="new-product-brand"
                  // Locked while adding: a late answer must not replace a newer choice.
                  disabled={addBrand.isPending}
                  onCreate={(name) => setNewBrand(name)}
                  // "Create …" only once the server has answered for exactly this name.
                  loading={brandSearch.searching}
                  notAdded={addBrand.isError ? addBrand.variables : null}
                  onQuery={(q) => {
                    brandSearch.setTyped(q);
                    if (addBrand.isError && q !== addBrand.variables) addBrand.reset();
                  }}
                  error={addBrand.isError ? addFailure(addBrand.error) : undefined}
                />
              </div>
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
                disabled={addCategory.isPending}
                required
                onCreate={(name) => addCategory.mutate(name)}
                notAdded={addCategory.isError ? addCategory.variables : null}
                onQuery={(q) => {
                  if (addCategory.isError && q !== addCategory.variables) addCategory.reset();
                }}
                error={
                  addCategory.isError ? addFailure(addCategory.error) : errorText("categoryId")
                }
                helper={categoryList.length ? T.categoryHelp : T.noCategories}
              />
            </div>
            <div data-field="handle" className="flex flex-col gap-2">
              <TextField
                label={T.handle}
                value={form.handle}
                autoComplete="off"
                spellCheck={false}
                placeholder={madeHandle || undefined}
                onValueChange={(v) => change("handle", v)}
                error={errorText("handle")}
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
        <Modal
          open={newBrand !== null}
          onClose={() => setNewBrand(null)}
          title={T.confirmBrand(newBrand ?? "")}
          closeLabel={PRODUCT.close}
          footer={
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                className={pillClass("secondary")}
                onClick={() => setNewBrand(null)}
              >
                {T.confirmBrandNo}
              </button>
              <button
                type="button"
                className={pillClass("primary")}
                onClick={() => {
                  if (newBrand) addBrand.mutate(newBrand);
                  setNewBrand(null);
                }}
              >
                {T.confirmBrandYes}
              </button>
            </div>
          }
        >
          <p className="text-body text-fg-primary">{T.confirmBrandBody}</p>
        </Modal>

        <aside className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-[calc(var(--admin-bar)+--spacing(4))]">
          <AlreadyInShop typed={form[lastTyped]} />
        </aside>
      </div>
    </Page>
  );
}

/** Why adding a brand or category failed; "Try again" only where trying again can help. */
function addFailure(err: Error): string {
  if (err instanceof ApiError && err.state === "forbidden") return T.addForbidden;
  if (err instanceof ApiError && (err.status === 400 || err.status === 409 || err.status === 422)) {
    return T.addRefused;
  }
  return T.addFailed;
}

/** The sentence for a create that failed; null for none, or one the SKU field shows. */
function failureOf(error: Error | null): { title: string; body: string } | null {
  if (!error) return null;
  if (error instanceof NotCreated) {
    if (error.reason === "sku" || error.reason === "handle") return null;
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
