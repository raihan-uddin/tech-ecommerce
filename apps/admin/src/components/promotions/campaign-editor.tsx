"use client";

import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Checkbox, Modal, Toggle, cx, formatPrice } from "@technova/ui";
import { IconBolt } from "@technova/ui/icons";
import { useRouter } from "next/navigation";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { PROMOTIONS } from "../../lib/messages.ts";
import {
  campaignOf,
  campaignSteps,
  categoryOptions,
  checkCampaign,
  draftOfList,
  emptyCampaign,
  flashQuantity,
  isSaleForEveryone,
  changedListFields,
  listBody,
  needsFill,
  runState,
  sells,
  willSell,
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
import { StatePill, discountText } from "./promotions-screen.tsx";
import { RadioPills } from "./radio-pills.tsx";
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
  const saved = loaded ? campaignOf(loaded.list) : null;
  const savedOverride = saved?.include_below_margin === true;
  const quantities = useMemo(
    () => (loaded?.flash?.products ?? []).map((p) => p.quantity),
    [loaded],
  );
  const mixed = flashQuantity(quantities).mixed;
  const initial = useMemo(
    () =>
      loaded
        ? draftOfList(loaded.list, { enabled: loaded.flash?.enabled ?? false, quantities })
        : emptyCampaign(),
    [loaded, quantities],
  );
  const [draft, setDraft] = useState<CampaignDraft>(initial);
  const [showErrors, setShowErrors] = useState(false);
  const [override, setOverride] = useState(savedOverride);
  const [reason, setReason] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  // A first save that failed half way keeps the (switched off, empty) list it made: used again.
  const [createdId, setCreatedId] = useState<string | null>(null);
  // This page's save switched the running campaign off for its new prices, and it is not on
  // again yet (set before the request: it may be off). Shown as Off until a save finishes.
  const [paused, setPaused] = useState(false);
  // The name and dates as this page last wrote them: a save sends only what changed since.
  const written = useRef(initial);
  // After this page's own write the list's version is its own: no check for others' changes.
  const wroteHere = useRef(false);
  // An empty list without a campaign yet (such a first save) is a campaign still to fill: the
  // server fills an empty list. Bulk prices, a customer group's prices and lists priced by hand
  // are never campaigns here.
  const empty = loaded !== null && !saved && (loaded.flash?.products.length ?? 0) === 0;
  const madeElsewhere = loaded !== null && (!isSaleForEveryone(loaded.list) || (!saved && !empty));
  const canEdit = rights.edit && !madeElsewhere;
  // What the fill would do with products below the margin: the Owner chooses; anybody else's
  // fill leaves them out (warned in the confirmation).
  const includeBelow = rights.owner && override;
  // Switched on (or maybe still on, after a pause that failed): a refill pauses it first.
  const wasActive = loaded?.list.status === "active" || paused;
  // A saved campaign that starts selling again (switched on, or an ended one given a later end)
  // is refilled: its prices are those of the preview staff confirm.
  const savedSells = loaded !== null && sells(loaded.list, now) && !paused;
  const goesOn = loaded !== null && willSell(draft, now) && !savedSells;
  const fill = needsFill(saved, draft, rights.owner ? override : savedOverride) || goesOn;
  const losesOverride = fill && savedOverride && !rights.owner;
  const dirty = isDirty(initial, draft) || override !== savedOverride || paused;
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
  const scope = scopeBody(draft);
  const hasScope = !errors.scope;
  const body = scope && { ...scope, ...(includeBelow ? { include_below_margin: true } : {}) };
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
  // The save fills from what staff saw: the preview must be the one of the form as it is.
  const fresh =
    debouncedKey === bodyKey &&
    preview.isSuccess &&
    !preview.isPlaceholderData &&
    !preview.isFetching;
  const below = answer?.skipped.below_margin ?? 0;
  const reasonOk = !(includeBelow && fill) || reason.trim().length >= 3;
  // A valid form saves from a preview of itself; an invalid one may be sent to show its errors.
  const valid = !Object.keys(errors).length;
  const waitsForPreview = valid && fill && !fresh;

  // New products of a flash deal get the one quantity shown; with different ones, staff are told.
  const capsNew = draft.flash && fill && !mixed && draft.quantity.trim() !== "";
  const mixedNew = draft.flash && fill && mixed && draft.quantity === initial.quantity;
  const save = useMutation({
    mutationFn: async () => {
      let id = loaded?.list.id ?? createdId;
      let wrote = false;
      let switchedOff = false;
      // Saved, but the sold-out check after the fill could not run (the server says so).
      let warning: string | undefined;
      const changed = changedListFields(written.current, draft);
      const steps = campaignSteps({
        isNew: id === null,
        wasActive,
        active: draft.active,
        fields: Object.keys(changed).length > 0,
        fill,
        flash:
          draft.flash !== initial.flash ||
          (draft.flash && (draft.quantity !== initial.quantity || fill)),
      });
      // Changed by someone else since this page loaded it: nothing is written over it.
      // (A server-side check of the version would close the last gap; see the PR.)
      if (loaded && !wroteHere.current && steps.length) {
        const fresh = await adminFetch<{ price_list: PriceList }>(
          `/admin/price-lists/${loaded.list.id}`,
        );
        if ((fresh.price_list.updated_at ?? null) !== (loaded.list.updated_at ?? null)) {
          throw Object.assign(new Error("changed elsewhere"), { stale: true });
        }
      }
      const wrote_ = () => {
        wrote = true;
        wroteHere.current = true;
      };
      try {
        for (const step of steps) {
          if (step === "create") {
            // Switched off and empty: nothing a shopper sees until the last step.
            const made = await adminFetch<{ price_list: PriceList }>("/admin/price-lists", {
              method: "POST",
              body: { ...listBody(draft, false), type: "sale" },
            });
            id = made.price_list.id;
            setCreatedId(id);
            // An empty list switched off: "could not be saved" stays true if the next step fails.
            written.current = draft;
          } else if (step === "fields") {
            // A running campaign is paused for its new prices (or switched off by staff); else
            // the status is left as it is.
            const pause = wasActive && (fill || !draft.active);
            if (pause && draft.active) {
              switchedOff = true;
              setPaused(true);
            }
            await adminFetch(`/admin/price-lists/${id}`, {
              method: "POST",
              body: { ...changed, ...(pause ? { status: "draft" } : {}) },
            });
            written.current = { ...written.current, ...draft };
            wrote_();
          } else if (step === "fill") {
            const filled = await adminFetch<{ warning?: string }>(
              `/admin/price-lists/${id}/campaign`,
              {
                method: "POST",
                body: {
                  campaign: scope,
                  ...(includeBelow ? { below_margin_reason: reason.trim() } : {}),
                },
              },
            );
            warning = filled.warning ?? warning;
            wrote_();
          } else if (step === "flash") {
            // Quantities when staff typed one, or after a fill with one quantity for all (new
            // products get it too); caps set per product stay otherwise.
            let quantities: Record<string, number | null> | undefined;
            if (draft.flash && (draft.quantity !== initial.quantity || capsNew)) {
              const q = draft.quantity.trim() ? Number(draft.quantity.trim()) : null;
              const deal = await adminFetch<FlashAnswer>(`/admin/price-lists/${id}/flash-deal`);
              quantities = Object.fromEntries(deal.flash_deal.products.map((p) => [p.id, q]));
            }
            await adminFetch(`/admin/price-lists/${id}/flash-deal`, {
              method: "POST",
              body: { flash_deal: draft.flash, ...(quantities ? { quantities } : {}) },
            });
            wrote_();
          } else {
            await adminFetch(`/admin/price-lists/${id}`, {
              method: "POST",
              body: { status: "active" },
            });
            wrote_();
          }
        }
      } catch (err) {
        throw Object.assign(err instanceof Error ? err : new Error(String(err)), {
          wrote,
          switchedOff,
        });
      }
      return { id: id!, warning };
    },
    onSuccess: async ({ id, warning }) => {
      toast(
        warning
          ? { variant: "warning", message: T.savedCapCheck }
          : { variant: "success", message: T.saved },
      );
      setReason("");
      await qc.invalidateQueries({ queryKey: ["sale-lists"] });
      if (!loaded) router.replace(`/promotions/campaigns/${id}`);
      else await qc.invalidateQueries({ queryKey: ["campaign", id] });
    },
    // The form stays as typed, on this page, with what went wrong.
    onError: (err: Error & { wrote?: boolean; switchedOff?: boolean; stale?: boolean }) => {
      const nothing =
        !err.wrote &&
        err instanceof ApiError &&
        err.status === 400 &&
        /No product/.test(err.detail ?? "");
      // Paused by this save: its own alert stays until the campaign is on again.
      setFailure(
        err.stale
          ? T.stale
          : nothing
            ? T.nothing
            : err.switchedOff || paused
              ? null
              : err.wrote
                ? T.partly
                : T.failed,
      );
    },
  });

  function submit() {
    setShowErrors(true);
    if (Object.keys(errors).length || !reasonOk) {
      setFailure(T.fixFirst);
      return;
    }
    if (fill) setConfirming(true);
    else save.mutate();
  }

  const state = paused ? "draft" : loaded ? runState(loaded.list, now) : null;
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
              disabled={!dirty || save.isPending || waitsForPreview}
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
      {canEdit && dirty && waitsForPreview && !preview.isError ? (
        <p role="status" className="text-body-sm text-fg-muted">
          {T.needPreview}
        </p>
      ) : null}
      {paused && !save.isPending ? (
        <p
          role="alert"
          className="rounded-xl bg-status-danger-soft px-3.5 py-2.5 text-body-sm text-status-danger-text"
        >
          {T.partlyOff}
        </p>
      ) : null}
      {failure ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-xl bg-status-danger-soft px-3.5 py-2.5 text-body-sm text-status-danger-text"
        >
          <p>{failure}</p>
          {failure === T.stale && loaded ? (
            <button
              type="button"
              className={pillClass("secondary")}
              onClick={() => void qc.invalidateQueries({ queryKey: ["campaign", loaded.list.id] })}
            >
              {T.loadAgain}
            </button>
          ) : null}
        </div>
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
            <RadioPills
              label={T.discountKind}
              value={draft.discount.type}
              options={[
                { value: "percentage", label: T.percent },
                { value: "amount", label: T.amount },
              ]}
              onChange={(type) => set("discount", { ...draft.discount, type })}
            />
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
                helper={
                  mixed && draft.quantity === initial.quantity ? T.mixedQuantity : T.quantityHelp
                }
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
            onRetry={() => void preview.refetch()}
          />
          {savedOverride && !rights.owner ? (
            <p role="note" className={cx(cardClass, "text-body-sm text-fg-secondary")}>
              {T.overrideByOwner}
            </p>
          ) : null}
          {rights.owner && canEdit && (below > 0 || override) ? (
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
      <Modal
        open={confirming}
        onClose={() => setConfirming(false)}
        title={T.confirmTitle}
        closeLabel={T.close}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              className={pillClass("secondary")}
              onClick={() => setConfirming(false)}
            >
              {T.confirmCancel}
            </button>
            <button
              type="button"
              className={pillClass("primary")}
              disabled={!answer?.products}
              onClick={() => {
                setConfirming(false);
                save.mutate();
              }}
            >
              {T.confirmSave}
            </button>
          </div>
        }
      >
        <div className="flex flex-col gap-3 text-body text-fg-primary">
          {answer && scope ? (
            <p>
              {answer.products
                ? T.confirmBody(answer.products, discountText(scope.type, scope.value))
                : T.confirmNone}
            </p>
          ) : null}
          <p className="text-body-sm text-fg-secondary">{T.confirmReplaces}</p>
          {wasActive && draft.active ? (
            <p className="text-body-sm text-fg-secondary">{T.confirmPause}</p>
          ) : null}
          {mixedNew ? (
            <p className="rounded-xl bg-status-warning-soft px-3.5 py-2.5 text-body-sm">
              {T.mixedNew}
            </p>
          ) : null}
          {!draft.active ? <p className="text-fg-secondary">{T.confirmOff}</p> : null}
          {losesOverride ? (
            <p className="rounded-xl bg-status-warning-soft px-3.5 py-2.5 text-body-sm">
              {T.overrideLost}
            </p>
          ) : null}
        </div>
      </Modal>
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
      // A saved time with seconds (23:59:59) keeps them.
      step={value.length > 16 ? 1 : 60}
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
  onRetry,
}: {
  answer: CampaignAnswer | undefined;
  loading: boolean;
  failed: boolean;
  ready: boolean;
  onRetry: () => void;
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
        ) : failed && !loading ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-body-sm text-status-danger-text">{T.previewFailed}</p>
            <button type="button" className={pillClass("secondary")} onClick={onRetry}>
              {T.retry}
            </button>
          </div>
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
