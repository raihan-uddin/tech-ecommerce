"use client";

import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Checkbox, Toggle, cx, formatPrice } from "@technova/ui";
import { IconBolt } from "@technova/ui/icons";
import { useRouter } from "next/navigation";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { PROMOTIONS } from "../../lib/messages.ts";
import {
  campaignOf,
  isSaleForEveryone,
  categoryOptions,
  checkCampaign,
  draftOfList,
  emptyCampaign,
  listBody,
  runState,
  scopeBody,
  type CampaignAnswer,
  type CampaignDraft,
  type FlashProduct,
  type PriceList,
  type promotionRights,
} from "../../lib/promotions.ts";
import { isDirty } from "../../lib/ui.ts";
import { ErrorState, LoadingState } from "../screen-state.tsx";
import {
  Card,
  Combobox,
  PageHeader,
  TextField,
  cardClass,
  pillClass,
  useToast,
} from "../ui/index.ts";
import { useLeaveWarning } from "../product/use-leave-warning.ts";
import { StatePill } from "./promotions-screen.tsx";
import { useNow } from "./use-now.ts";

const T = PROMOTIONS.editor;
type Rights = ReturnType<typeof promotionRights>;
type FlashAnswer = { flash_deal: { enabled: boolean; showing: boolean; products: FlashProduct[] } };
type Loaded = { list: PriceList; flash: FlashAnswer["flash_deal"] | null };

async function loadCampaign(id: string): Promise<Loaded> {
  const { price_list: list } = await adminFetch<{ price_list: PriceList }>(
    `/admin/price-lists/${id}`,
  );
  const flash = await adminFetch<FlashAnswer>(`/admin/price-lists/${id}/flash-deal`);
  return { list, flash: flash.flash_deal };
}

/** A campaign: a new one (`id` null) or a saved sale price list (B02 148:955 layout). */
export function CampaignEditor({ id, rights }: { id: string | null; rights: Rights }) {
  const loaded = useQuery({
    queryKey: ["campaign", id],
    queryFn: () => loadCampaign(id!),
    enabled: id !== null,
    refetchOnWindowFocus: false,
  });
  if (id === null) return <Editor rights={rights} loaded={null} />;
  if (loaded.isPending) return <LoadingState />;
  if (loaded.isError) {
    const state = loaded.error instanceof ApiError ? loaded.error.state : "error";
    return <ErrorState state={state} onRetry={() => void loaded.refetch()} />;
  }
  // A key per saved version: the form starts again from what was saved.
  return (
    <Editor
      key={JSON.stringify(loaded.data.list) + JSON.stringify(loaded.data.flash)}
      rights={rights}
      loaded={loaded.data}
    />
  );
}

type Brand = { id: string; name: string };
type Category = { id: string; name: string; parent_category_id: string | null };
type FoundProduct = { id: string; title: string; skus?: string[] };

function Editor({ rights, loaded }: { rights: Rights; loaded: Loaded | null }) {
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useToast();
  const now = useNow();
  const initial = useMemo(
    () =>
      loaded
        ? draftOfList(loaded.list, {
            enabled: loaded.flash?.enabled ?? false,
            quantities: (loaded.flash?.products ?? []).map((p) => p.quantity ?? 0),
          })
        : emptyCampaign(),
    [loaded],
  );
  const [draft, setDraft] = useState<CampaignDraft>(initial);
  const [showErrors, setShowErrors] = useState(false);
  const [override, setOverride] = useState(false);
  const [reason, setReason] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  // Bulk prices, a customer group's prices and lists made by hand are never campaigns here.
  const madeElsewhere =
    loaded !== null && (!campaignOf(loaded.list) || !isSaleForEveryone(loaded.list));
  const canEdit = rights.edit && !madeElsewhere;
  const dirty = isDirty(initial, draft) || (override && reason.trim().length > 0);
  useLeaveWarning(dirty);

  const errors = checkCampaign(draft, T.checks);
  const shown = showErrors ? errors : {};
  const set = <K extends keyof CampaignDraft>(key: K, value: CampaignDraft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setFailure(null);
  };
  const setScope = (key: keyof CampaignDraft["scope"], value: string[]) =>
    set("scope", { ...draft.scope, [key]: value });

  // Pickers.
  const brands = useQuery({
    queryKey: ["brands", "all"],
    queryFn: () => adminFetch<{ brands: Brand[] }>("/admin/brands?limit=200"),
  });
  const categories = useQuery({
    queryKey: ["product-categories"],
    queryFn: () =>
      adminFetch<{ product_categories: Category[] }>(
        "/admin/product-categories?fields=id,name,parent_category_id&limit=1000",
      ),
  });
  const [productQuery, setProductQuery] = useState("");
  const q = useDeferredValue(productQuery.trim());
  const found = useQuery({
    queryKey: ["promo-products", q],
    queryFn: () =>
      adminFetch<{ products: FoundProduct[] }>(
        `/admin/products-overview?tab=all&limit=20&q=${encodeURIComponent(q)}`,
      ),
    enabled: q.length >= 2,
  });
  // Names of the products already chosen (a saved campaign keeps their ids only).
  const chosen = useQueries({
    queries: draft.scope.product_ids.slice(0, 50).map((pid) => ({
      queryKey: ["product-title", pid],
      queryFn: async () =>
        (await adminFetch<{ product: FoundProduct }>(`/admin/products/${pid}?fields=id,title`))
          .product,
      staleTime: Infinity,
    })),
  });
  const productOptions = useMemo(() => {
    const out = new Map<string, { value: string; label: string; meta?: string }>();
    for (const c of chosen)
      if (c.data) out.set(c.data.id, { value: c.data.id, label: c.data.title });
    for (const p of found.data?.products ?? []) {
      out.set(p.id, { value: p.id, label: p.title, ...(p.skus?.[0] ? { meta: p.skus[0] } : {}) });
    }
    return [...out.values()];
  }, [chosen, found.data]);

  // Live preview: asked again a moment after the scope or the discount stops changing.
  const body = scopeBody(draft);
  const hasScope = !errors.scope;
  const bodyKey = JSON.stringify(body);
  const [debouncedKey, setDebouncedKey] = useState(bodyKey);
  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedKey(bodyKey), 400);
    return () => window.clearTimeout(t);
  }, [bodyKey]);
  const preview = useQuery({
    queryKey: ["campaign-preview", debouncedKey],
    queryFn: () =>
      adminFetch<{ campaign: CampaignAnswer }>("/admin/price-campaigns/preview", {
        method: "POST",
        body: JSON.parse(debouncedKey) as object,
      }),
    enabled: body !== null && hasScope && debouncedKey === bodyKey,
    placeholderData: (prev) => prev,
    refetchOnWindowFocus: false,
  });
  const answer = body && hasScope ? preview.data?.campaign : undefined;
  const below = answer?.skipped.below_margin ?? 0;
  const reasonOk = !override || reason.trim().length >= 3;

  const save = useMutation({
    mutationFn: async () => {
      let id = loaded?.list.id ?? null;
      if (id) {
        await adminFetch(`/admin/price-lists/${id}`, { method: "POST", body: listBody(draft) });
      } else {
        const made = await adminFetch<{ price_list: PriceList }>("/admin/price-lists", {
          method: "POST",
          body: { ...listBody(draft), type: "sale" },
        });
        id = made.price_list.id;
      }
      try {
        await adminFetch(`/admin/price-lists/${id}/campaign`, {
          method: "POST",
          body: {
            campaign: scopeBody(draft),
            ...(override && rights.owner ? { below_margin_reason: reason.trim() } : {}),
          },
        });
        if (draft.flash || initial.flash) {
          const deal = await adminFetch<FlashAnswer>(`/admin/price-lists/${id}/flash-deal`);
          const quantity = draft.quantity.trim() ? Number(draft.quantity.trim()) : null;
          await adminFetch(`/admin/price-lists/${id}/flash-deal`, {
            method: "POST",
            body: {
              flash_deal: draft.flash,
              ...(draft.flash
                ? {
                    quantities: Object.fromEntries(
                      deal.flash_deal.products.map((p) => [p.id, quantity]),
                    ),
                  }
                : {}),
            },
          });
        }
      } catch (err) {
        // The list exists; its prices or deal did not go through.
        throw Object.assign(err instanceof Error ? err : new Error(String(err)), { savedId: id });
      }
      return id;
    },
    onSuccess: async (id) => {
      toast({ variant: "success", message: T.saved });
      setOverride(false);
      setReason("");
      await qc.invalidateQueries({ queryKey: ["sale-lists"] });
      if (!loaded) router.replace(`/promotions/campaigns/${id}`);
      else await qc.invalidateQueries({ queryKey: ["campaign", id] });
    },
    onError: (err: Error & { savedId?: string }) => {
      const nothing =
        err instanceof ApiError && err.status === 400 && /No product/.test(err.detail ?? "");
      setFailure(nothing ? T.nothing : err.savedId ? T.partly : T.failed);
      if (err.savedId && !loaded) router.replace(`/promotions/campaigns/${err.savedId}`);
    },
  });

  function submit() {
    setShowErrors(true);
    if (Object.keys(errors).length || !reasonOk) {
      setFailure(T.fixFirst);
      return;
    }
    save.mutate();
  }

  const state = loaded ? runState(loaded.list, now) : null;
  const brandOptions = (brands.data?.brands ?? []).map((b) => ({ value: b.id, label: b.name }));
  const catOptions = categoryOptions(categories.data?.product_categories ?? []);

  return (
    <main className="flex flex-col gap-4.5">
      <PageHeader
        back={{ href: "/promotions", label: T.back }}
        title={loaded?.list.title ?? T.newTitle}
        meta={
          state ? (
            <span className="inline-flex flex-wrap items-center gap-2">
              {T.meta.saved(PROMOTIONS.state[state])} <StatePill state={state} />
            </span>
          ) : (
            T.meta.new
          )
        }
        actions={
          canEdit ? (
            <button
              type="button"
              onClick={submit}
              disabled={!dirty || save.isPending}
              aria-busy={save.isPending || undefined}
              className={pillClass("primary")}
            >
              {save.isPending ? T.saving : T.save}
            </button>
          ) : undefined
        }
      />
      {madeElsewhere ? (
        <p role="note" className="rounded-xl bg-status-warning-soft px-3.5 py-2.5 text-body-sm">
          {T.notSale}
        </p>
      ) : !rights.edit ? (
        <p role="note" className="rounded-xl bg-surface-tile px-3.5 py-2.5 text-body-sm">
          {T.readOnly}
        </p>
      ) : null}
      {failure ? (
        <p
          role="alert"
          className="rounded-xl bg-status-danger-soft px-3.5 py-2.5 text-body-sm text-status-danger-text"
        >
          {failure}
        </p>
      ) : null}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <fieldset disabled={!canEdit} className="flex min-w-0 flex-1 flex-col gap-4">
          <Card title={T.basics}>
            <TextField
              label={T.name}
              helper={T.nameHelp}
              placeholder={T.namePlaceholder}
              value={draft.title}
              onValueChange={(v) => set("title", v)}
              error={shown.title}
              maxLength={120}
            />
            <Toggle
              label={T.on}
              meta={T.onHelp}
              checked={draft.active}
              onChange={(e) => set("active", e.target.checked)}
            />
            <div className="grid gap-3 md:grid-cols-2">
              <DateField
                label={T.starts}
                value={draft.starts}
                onChange={(v) => set("starts", v)}
                error={shown.starts}
              />
              <DateField
                label={T.ends}
                value={draft.ends}
                onChange={(v) => set("ends", v)}
                error={shown.ends}
              />
            </div>
            <p className="text-caption text-fg-muted">{T.datesHelp}</p>
          </Card>
          <Card title={T.scope}>
            <p className="text-body-sm text-fg-secondary">{T.scopeHelp}</p>
            <div className="grid gap-3 md:grid-cols-2">
              <Combobox
                multiple
                label={T.brands}
                placeholder={T.anyBrand}
                options={brandOptions}
                value={draft.scope.brand_ids}
                onChange={(v) => setScope("brand_ids", v)}
                recentKey="promo-brands"
                disabled={!canEdit}
              />
              <Combobox
                multiple
                label={T.categories}
                placeholder={T.anyCategory}
                options={catOptions}
                value={draft.scope.category_ids}
                onChange={(v) => setScope("category_ids", v)}
                recentKey="promo-categories"
                disabled={!canEdit}
              />
            </div>
            <Combobox
              multiple
              label={T.products}
              placeholder={T.productsPlaceholder}
              options={productOptions}
              value={draft.scope.product_ids}
              onChange={(v) => setScope("product_ids", v)}
              onQueryChange={setProductQuery}
              error={shown.scope}
              disabled={!canEdit}
            />
          </Card>
          <Card title={T.discount}>
            <div role="radiogroup" aria-label={T.discountKind} className="flex gap-2">
              {(["percentage", "amount"] as const).map((type) => (
                <button
                  key={type}
                  type="button"
                  role="radio"
                  aria-checked={draft.discount.type === type}
                  onClick={() => set("discount", { ...draft.discount, type })}
                  className={cx(
                    "rounded-full px-3.5 py-1.5 text-body-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                    draft.discount.type === type
                      ? "bg-brand-primary text-brand-on-primary"
                      : "border border-line-default bg-surface-card text-fg-primary",
                  )}
                >
                  {type === "percentage" ? T.percent : T.amount}
                </button>
              ))}
            </div>
            <TextField
              label={T.value(draft.discount.type)}
              inputMode="numeric"
              value={draft.discount.value}
              onValueChange={(v) => set("discount", { ...draft.discount, value: v })}
              error={shown.value}
            />
          </Card>
          <Card
            title={
              <span className="inline-flex items-center gap-2">
                <IconBolt size={18} aria-hidden className="text-brand-primary-text" />
                {T.flashTitle}
              </span>
            }
          >
            <Toggle
              label={T.flashSwitch}
              meta={T.flashHelp}
              checked={draft.flash}
              onChange={(e) => set("flash", e.target.checked)}
            />
            {draft.flash ? (
              <TextField
                label={T.quantity}
                helper={T.quantityHelp}
                inputMode="numeric"
                value={draft.quantity}
                onValueChange={(v) => set("quantity", v)}
                error={shown.quantity}
              />
            ) : null}
          </Card>
        </fieldset>
        <aside className="flex w-full shrink-0 flex-col gap-4 lg:sticky lg:top-(--admin-bar) lg:w-100">
          <Preview
            answer={answer}
            loading={preview.isFetching}
            failed={preview.isError}
            ready={body !== null && hasScope}
          />
          {below > 0 && rights.owner && canEdit ? (
            <section className={cardClass} aria-label={T.override}>
              <Checkbox
                label={T.override}
                meta={T.overrideHelp}
                checked={override}
                onChange={(e) => setOverride(e.target.checked)}
              />
              {override ? (
                <TextField
                  label={T.reason}
                  placeholder={T.reasonPlaceholder}
                  value={reason}
                  onValueChange={setReason}
                  error={showErrors && !reasonOk ? T.reasonNeeded : null}
                  maxLength={500}
                />
              ) : null}
            </section>
          ) : null}
        </aside>
      </div>
    </main>
  );
}

function DateField({
  label,
  value,
  onChange,
  error,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string | undefined;
}) {
  return (
    <TextField
      label={label}
      type="datetime-local"
      value={value}
      onValueChange={onChange}
      error={error ?? null}
    />
  );
}

function Preview({
  answer,
  loading,
  failed,
  ready,
}: {
  answer: CampaignAnswer | undefined;
  loading: boolean;
  failed: boolean;
  ready: boolean;
}) {
  const skips = answer
    ? (Object.entries(answer.skipped) as [keyof CampaignAnswer["skipped"], number][]).filter(
        ([, n]) => n > 0,
      )
    : [];
  return (
    <section
      className={cardClass}
      aria-labelledby="campaign-preview"
      aria-busy={loading || undefined}
    >
      <div className="flex flex-col gap-0.5">
        <h2 id="campaign-preview" className="text-body-lg font-bold text-fg-primary">
          {T.preview}
        </h2>
        <p className="text-caption text-fg-muted">{T.previewHelp}</p>
      </div>
      <div role="status" className="flex flex-col gap-3">
        {!ready ? (
          <p className="text-body-sm text-fg-muted">{T.previewEmpty}</p>
        ) : failed && !answer ? (
          <p className="text-body-sm text-status-danger-text">{T.previewFailed}</p>
        ) : !answer ? (
          <p className="text-body-sm text-fg-muted">{T.previewLoading}</p>
        ) : (
          <>
            <p className="rounded-xl bg-status-success-soft p-3 text-body font-bold text-status-success-text">
              {T.willSell(answer.products)}
            </p>
            {answer.lowest_margin_pct !== undefined ? (
              <p className="flex justify-between text-body-sm">
                <span className="text-fg-secondary">{T.lowestMargin}</span>
                <span className="font-bold text-fg-primary">
                  {answer.lowest_margin_pct === null ? "–" : `${answer.lowest_margin_pct}%`}
                  {answer.not_checked ? (
                    <span className="ml-2 font-normal text-fg-muted">
                      {T.notChecked(answer.not_checked)}
                    </span>
                  ) : null}
                </span>
              </p>
            ) : null}
            {answer.lines.length ? (
              <ul className="flex max-h-80 flex-col gap-2 overflow-y-auto" aria-label={T.preview}>
                {answer.lines.map((l) => (
                  <li key={l.variant_id} className="flex items-baseline gap-2 text-body-sm">
                    <span className="min-w-0 flex-1 truncate text-fg-primary">{l.title}</span>
                    <s className="shrink-0 text-fg-muted">{formatPrice(l.price)}</s>
                    <span className="shrink-0 font-bold text-fg-primary">
                      {formatPrice(l.sale)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            {answer.lines_cut ? (
              <p className="text-caption text-fg-muted">{T.linesCut(answer.lines.length)}</p>
            ) : null}
            {skips.length ? (
              <ul className="flex flex-col gap-1 rounded-xl bg-status-warning-soft p-3 text-body-sm text-fg-primary">
                {skips.map(([reason, n]) => (
                  <li key={reason}>{T.skipped[reason](n)}</li>
                ))}
              </ul>
            ) : null}
            {answer.below_margin_products?.length ? (
              <div className="flex flex-col gap-1">
                <p className="text-caption font-semibold text-fg-secondary">{T.belowNames}</p>
                <ul className="flex flex-col gap-0.5 text-body-sm text-fg-primary">
                  {answer.below_margin_products.map((p) => (
                    <li key={p.product_id}>{p.title}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
