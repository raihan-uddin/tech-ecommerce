"use client";

import { Alert, Button, cx, formatPrice, Modal, Skeleton, Toggle } from "@technova/ui";
import { belowMinMargin } from "@technova/clients/pricing-guard";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { PRICES, SALE, SCREEN_STATES } from "../../lib/messages.ts";
import {
  amountFromPercent,
  formatWhen,
  formDirty,
  formOf,
  openSale,
  parsePercent,
  percentFromAmount,
  saleBody,
  saleNow,
  salePath,
  typedAmount,
  type Sale,
  type SaleAnswer,
  type SaleForm,
} from "../../lib/sale.ts";
import { TextField } from "../ui/index.ts";
import { Card } from "./card.tsx";
import { useProduct } from "./context.ts";

type Variant = { id: string; title?: string | null; sku: string | null };

/** The query the Sale card and the cash tile share, so a save shows on both. */
export const saleKey = (variant: string) => ["variant-sale", variant];

export function useSale(variant: string, enabled: boolean) {
  return useQuery({
    queryKey: saleKey(variant),
    queryFn: () => adminFetch<SaleAnswer>(salePath(variant)),
    enabled,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

/**
 * "৳4,500 now, was ৳5,000 until 12 Jan, 6:00 pm": the sale customers get now (the variant's own
 * or a campaign's, whichever is lower), for the cash tile. Null when there is none.
 */
export function saleLine(s: Sale): string | null {
  const live = saleNow(s);
  if (!live || s.paid_amount === null) return null;
  const until = live.ends_at ? formatWhen(live.ends_at) : null;
  return until
    ? SALE.now(formatPrice(live.amount!), formatPrice(s.paid_amount), until)
    : `${formatPrice(live.amount!)} · ${formatPrice(s.paid_amount)}`;
}

/** One Sale card per variant (B06 card style). Hidden without `prices.view`. */
export function SaleCards() {
  const { product, rights } = useProduct();
  if (!rights.price.view) return null;
  const variants = product.variants ?? [];
  return (
    <>
      {variants.map((v) => (
        <SaleCard
          key={v.id}
          variant={v}
          title={
            variants.length > 1
              ? SALE.titleOf(PRICES.variant(v.title || PRICES.untitled, v.sku))
              : SALE.title
          }
        />
      ))}
    </>
  );
}

function SaleCard({ variant, title }: { variant: Variant; title: string }) {
  const { rights } = useProduct();
  const query = useSale(variant.id, true);
  if (query.isPending || (query.isError && query.isFetching)) {
    return (
      <Card title={title} save={{ isPending: false, error: null, saved: false }}>
        <p className="sr-only" role="status">
          {SALE.loading}
        </p>
        <Skeleton className="h-16 rounded-lg" />
      </Card>
    );
  }
  if (query.isError) {
    const forbidden = query.error instanceof ApiError && query.error.state === "forbidden";
    return (
      <Card title={title} save={{ isPending: false, error: null, saved: false }}>
        <Alert
          variant="error"
          live
          title={forbidden ? SCREEN_STATES.forbidden.title : SALE.loadError}
          action={
            forbidden ? null : (
              <Button variant="secondary" onClick={() => void query.refetch()}>
                {PRICES.retry}
              </Button>
            )
          }
        >
          {forbidden ? SCREEN_STATES.forbidden.body : SCREEN_STATES.error.body}
        </Alert>
      </Card>
    );
  }
  return (
    <SaleEditor
      // A new answer (a save, an end) fills the form anew.
      key={JSON.stringify(openSale(query.data.sale))}
      variant={variant}
      title={title}
      sale={query.data.sale}
      canEdit={rights.price.card}
      owner={rights.owner === true}
    />
  );
}

function SaleEditor({
  variant,
  title,
  sale: s,
  canEdit,
  owner,
}: {
  variant: Variant;
  title: string;
  sale: Sale;
  canEdit: boolean;
  owner: boolean;
}) {
  const qc = useQueryClient();
  const saved = formOf(s);
  const [form, setForm] = useState<SaleForm>(saved);
  const [shown, setShown] = useState<string | null>(null);
  const [ask, setAsk] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const open = openSale(s);
  const paid = s.paid_amount;
  const sellable = !s.call_for_price && paid !== null;
  const editable = canEdit && sellable;
  const dirty = editable && formDirty(form, saved, paid);

  const set = (patch: Partial<SaleForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    setShown(null);
    setProblem(null);
    if (mutation.isSuccess) mutation.reset();
  };

  const built = paid === null ? null : saleBody(form, paid);
  const amount = paid === null ? null : typedAmount(form, paid);
  const margin = s.margin;
  const below =
    margin && amount !== null && margin.cost_amount !== null
      ? belowMinMargin(amount, margin.cost_amount, margin.min_margin_pct)
      : false;

  const apply = (answer: SaleAnswer) => qc.setQueryData(saleKey(variant.id), answer);
  const mutation = useMutation({
    mutationFn: async () => {
      if (!built || "error" in built) {
        setShown(built && "error" in built ? built.error : "price");
        return false;
      }
      try {
        apply(
          await adminFetch<SaleAnswer>(salePath(variant.id), { method: "POST", body: built.body }),
        );
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          // Below the margin (or another price save of the variant still running).
          setProblem(below ? SALE.refused : SCREEN_STATES.conflict.body);
          return false;
        }
        if (err instanceof ApiError && err.status === 400) {
          setProblem(err.detail ?? PRICES.saveError.body);
          return false;
        }
        throw err;
      }
      return true;
    },
  });
  const end = useMutation({
    mutationFn: async () => {
      apply(await adminFetch<SaleAnswer>(salePath(variant.id), { method: "DELETE" }));
      setAsk(false);
    },
  });

  const previewOther =
    amount !== null && paid && amount < paid
      ? form.by === "percent"
        ? SALE.isAmount(formatPrice(amount))
        : SALE.isPercent(percentFromAmount(paid, amount))
      : null;
  const error = shown ? (SALE.errors[shown] ?? null) : null;
  const last = s.sales.find((x) => x.state === "ended" || x.state === "cancelled");

  return (
    <Card
      title={title}
      save={{ isPending: mutation.isPending, error: null, saved: mutation.data === true }}
      dirty={dirty}
      saveLabel={SALE.save}
      onSave={editable ? () => mutation.mutate() : undefined}
      actions={
        editable && open ? (
          <Button variant="secondary" onClick={() => setAsk(true)}>
            {open.state === "current" ? SALE.end : SALE.cancelUpcoming}
          </Button>
        ) : null
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-caption text-fg-muted">{SALE.help}</p>
        <Status sale={s} />
        {!open && last?.amount != null ? (
          <p className="text-body-sm text-fg-secondary">
            {last.state === "ended" && last.ends_at
              ? SALE.ended(formatPrice(last.amount), formatWhen(last.ends_at))
              : SALE.cancelled(formatPrice(last.amount))}
          </p>
        ) : null}
        {s.other_sales
          .filter((o) => o.state === "current" || o.state === "upcoming")
          .map((o) => (
            <p key={o.price_list_id} className="text-body-sm text-fg-secondary">
              {SALE.other(
                o.title,
                o.amount === null ? PRICES.none : formatPrice(o.amount),
                o.ends_at ? formatWhen(o.ends_at) : null,
              )}
            </p>
          ))}

        {s.call_for_price ? <Alert variant="info">{SALE.callForPrice}</Alert> : null}
        {!s.call_for_price && paid === null ? <Alert variant="info">{SALE.noPrice}</Alert> : null}
        {!canEdit ? <p className="text-body-sm text-fg-secondary">{SALE.readOnly}</p> : null}

        {editable ? (
          <>
            <fieldset className="flex flex-col gap-2">
              <legend className="text-body-sm font-semibold text-fg-primary">{SALE.by}</legend>
              <div className="grid max-w-xs grid-cols-2 gap-1 rounded-full bg-surface-tile p-1">
                {(["amount", "percent"] as const).map((by) => (
                  <label
                    key={by}
                    className={cx(
                      "relative flex min-h-9 cursor-pointer items-center justify-center rounded-full px-3 text-body-sm font-semibold transition-colors",
                      "has-focus-visible:outline-2 has-focus-visible:outline-offset-1 has-focus-visible:outline-focus-ring",
                      form.by === by
                        ? "bg-surface-card text-fg-primary shadow-card"
                        : "text-fg-secondary hover:text-fg-primary",
                    )}
                  >
                    <input
                      type="radio"
                      name={`sale-by-${variant.id}`}
                      value={by}
                      checked={form.by === by}
                      onChange={() => set({ by, text: switched(form, by, paid!) })}
                      className="absolute inset-0 cursor-pointer appearance-none rounded-full opacity-0"
                    />
                    {by === "amount" ? SALE.byAmount : SALE.byPercent}
                  </label>
                ))}
              </div>
            </fieldset>
            <TextField
              label={form.by === "amount" ? SALE.amountField : SALE.percentField}
              value={form.text}
              onValueChange={(text) => set({ text })}
              inputMode="numeric"
              helper={
                <span aria-live="polite">
                  {[SALE.paid(formatPrice(paid!)), previewOther].filter(Boolean).join(" ")}
                </span>
              }
              error={shown === "price" || shown === "above" || shown === "percent" ? error : null}
            />
            <div className="grid gap-3 md:grid-cols-2">
              <TextField
                label={SALE.starts}
                type="datetime-local"
                value={form.starts}
                onValueChange={(starts) => set({ starts })}
                error={shown === "dates" || shown === "order" ? error : null}
              />
              <TextField
                label={SALE.ends}
                type="datetime-local"
                value={form.ends}
                onValueChange={(ends) => set({ ends })}
                error={shown === "past" ? error : null}
              />
            </div>
            <div className="flex flex-col gap-0.5">
              <Toggle
                label={SALE.flash}
                checked={form.flash}
                onChange={(e) => set({ flash: e.target.checked })}
                aria-describedby={`flash-${variant.id}-help`}
              />
              <p id={`flash-${variant.id}-help`} className="pl-12 text-caption text-fg-muted">
                {SALE.flashHelp}
              </p>
            </div>
            {form.flash ? (
              <TextField
                label={SALE.quantity}
                helper={SALE.quantityHelp}
                value={form.quantity}
                onValueChange={(quantity) => set({ quantity })}
                inputMode="numeric"
                error={shown === "quantity" ? error : null}
              />
            ) : null}
            {below && margin?.lowest_allowed_amount != null ? (
              <Alert variant="warning" live>
                {SALE.belowMargin(margin.min_margin_pct, formatPrice(margin.lowest_allowed_amount))}{" "}
                {owner ? SALE.belowMarginOwner : SALE.belowMarginOthers}
              </Alert>
            ) : null}
            {below && owner ? (
              <TextField
                label={SALE.reason}
                value={form.reason}
                onValueChange={(reason) => set({ reason })}
                maxLength={500}
              />
            ) : null}
            {problem ? (
              <Alert variant="error" live title={PRICES.saveError.title}>
                {problem}
              </Alert>
            ) : null}
            {mutation.isError ? (
              <Alert variant="error" live title={PRICES.saveError.title}>
                {PRICES.saveError.body}
              </Alert>
            ) : null}
          </>
        ) : null}
      </div>

      <Modal
        open={ask}
        onClose={() => setAsk(false)}
        title={open?.state === "current" ? SALE.endTitle : SALE.cancelTitle}
        closeLabel={SALE.back}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => setAsk(false)}>
              {SALE.back}
            </Button>
            <Button onClick={() => end.mutate()} disabled={end.isPending}>
              {open?.state === "current" ? SALE.endConfirm : SALE.cancelConfirm}
            </Button>
          </div>
        }
      >
        <p className="text-body text-fg-primary">
          {open?.state === "current" ? SALE.endBody : SALE.cancelBody}
        </p>
        {end.isError ? (
          <Alert variant="error" live title={PRICES.saveError.title}>
            {PRICES.saveError.body}
          </Alert>
        ) : null}
      </Modal>
    </Card>
  );
}

/** The open sale in one line, with its flash badge. */
function Status({ sale: s }: { sale: Sale }) {
  const open = openSale(s);
  if (!open || open.amount === null || s.paid_amount === null) {
    return <p className="text-body font-semibold text-fg-primary">{SALE.none}</p>;
  }
  const until = open.ends_at ? formatWhen(open.ends_at) : "";
  const text =
    open.state === "current"
      ? SALE.now(formatPrice(open.amount), formatPrice(s.paid_amount), until)
      : SALE.upcoming(
          formatPrice(open.amount),
          open.starts_at ? formatWhen(open.starts_at) : "",
          until,
        );
  return (
    <div className="flex flex-col gap-1">
      <p className="flex flex-wrap items-center gap-2 text-body font-semibold text-fg-primary">
        {text}
        {open.flash ? (
          <span className="rounded-full bg-status-warning-soft px-2 py-0.5 text-caption text-status-warning-text">
            {SALE.flashBadge}
            {open.flash.quantity ? ` · ${open.flash.quantity}` : ""}
          </span>
        ) : null}
      </p>
      {open.flash?.sold_out ? (
        <p className="text-body-sm text-fg-secondary">{SALE.soldOut}</p>
      ) : null}
    </div>
  );
}

/** Switching ৳ ↔ % keeps the same sale: the typed value becomes the other one. */
function switched(form: SaleForm, by: SaleForm["by"], paid: number): string {
  if (form.by === by) return form.text;
  if (by === "percent") {
    const amount = Number(form.text.trim().replace(/,/g, ""));
    return /^\d[\d,]*$/.test(form.text.trim()) && amount < paid
      ? String(Math.round(percentFromAmount(paid, amount)))
      : "";
  }
  const pct = parsePercent(form.text);
  return typeof pct === "number" ? String(amountFromPercent(paid, pct)) : "";
}
