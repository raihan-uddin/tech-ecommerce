"use client";

import { Alert, Button, cx, formatPrice, Modal, Skeleton, Toggle } from "@technova/ui";
import { belowMinMargin } from "@technova/clients/pricing-guard";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { PRICES, SALE, SCREEN_STATES } from "../../lib/messages.ts";
import {
  applies,
  endPath,
  errorField,
  expectedOf,
  formatWhen,
  formDirty,
  formOf,
  openSale,
  percentFromAmount,
  saleBody,
  saleNow,
  salePath,
  sameForm,
  typed,
  typedAmount,
  type Sale,
  type SaleAnswer,
  type SaleForm,
  type SaleFormError,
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
    : SALE.nowOpenEnded(formatPrice(live.amount!), formatPrice(s.paid_amount));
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
  if (query.isPending || (query.isError && query.isFetching && !query.data)) {
    return (
      <Card title={title} save={{ isPending: false, error: null, saved: false }}>
        <p className="sr-only" role="status">
          {SALE.loading}
        </p>
        <Skeleton className="h-16 rounded-lg" />
      </Card>
    );
  }
  if (!query.data) {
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
      variant={variant}
      title={title}
      sale={query.data.sale}
      reload={async () => (await query.refetch()).data}
      // A save is checked against the margin: prices.edit and cost.view, as the server asks.
      canSave={rights.price.card && rights.price.costView}
      canEnd={rights.price.card}
      owner={rights.owner === true}
    />
  );
}

/** What went wrong with a save or an end, said in the card's own words. */
type Problem =
  { kind: "changed" } | { kind: "text"; text: string } | { kind: "forbidden" } | { kind: "error" };

function problemOf(err: unknown, owner: boolean): Problem {
  if (!(err instanceof ApiError)) return { kind: "error" };
  if (err.status === 403) return { kind: "forbidden" };
  if (err.status === 400) return { kind: "text", text: SALE.refused400 };
  if (err.status !== 409) return { kind: "error" };
  switch (err.code) {
    case "below_margin":
      return { kind: "text", text: owner ? SALE.needReason : SALE.refused };
    case "sale_changed":
      return { kind: "changed" };
    case "sale_list_changed":
      return { kind: "text", text: SALE.listChanged };
    default:
      // No code: another price save of this variant is still running.
      return { kind: "text", text: SALE.busy };
  }
}

function SaleEditor({
  variant,
  title,
  sale: s,
  reload,
  canSave,
  canEnd,
  owner,
}: {
  variant: Variant;
  title: string;
  sale: Sale;
  reload: () => Promise<SaleAnswer | undefined>;
  canSave: boolean;
  canEnd: boolean;
  owner: boolean;
}) {
  const qc = useQueryClient();
  const paid = s.paid_amount;
  const fresh = formOf(s);
  const freshKey = JSON.stringify(fresh);
  const [base, setBase] = useState(fresh);
  const [form, setForm] = useState<SaleForm>(fresh);
  const [seen, setSeen] = useState(freshKey);
  // What the last save sent: when the answer comes, the form follows it only if nothing was typed
  // since, so typing during a save is kept (and stays unsaved).
  const sent = useRef<SaleForm | null>(null);
  if (freshKey !== seen) {
    setSeen(freshKey);
    if (sameForm(form, base, paid) || (sent.current && sameForm(form, sent.current, paid))) {
      setForm(fresh);
    }
    setBase(fresh);
    sent.current = null;
  }
  const [shown, setShown] = useState<SaleFormError | null>(null);
  const [ask, setAsk] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [needReason, setNeedReason] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const fields = {
    price: useRef<HTMLInputElement>(null),
    starts: useRef<HTMLInputElement>(null),
    ends: useRef<HTMLInputElement>(null),
    quantity: useRef<HTMLInputElement>(null),
  };
  const open = openSale(s);
  const sellable = !s.call_for_price && paid !== null;
  const editable = canSave && sellable;
  const dirty = editable && formDirty(form, base, paid);

  const amount = paid === null ? null : typedAmount(form, paid);
  const margin = s.margin;
  const below =
    margin && amount !== null && margin.cost_amount !== null
      ? belowMinMargin(amount, margin.cost_amount, margin.min_margin_pct)
      : false;
  const askReason = owner && (below || needReason);

  const apply = (answer: SaleAnswer) => {
    setWarning(answer.warning ?? null);
    qc.setQueryData(saleKey(variant.id), answer);
  };
  const mutation = useMutation({
    mutationFn: async () => {
      const built = paid === null ? null : saleBody(form, paid, new Date(), askReason);
      if (!built || "error" in built) {
        const error = built && "error" in built ? built.error : "price";
        setShown(error);
        fields[errorField(error)].current?.focus();
        return false;
      }
      sent.current = form;
      try {
        apply(
          await adminFetch<SaleAnswer>(salePath(variant.id), {
            method: "POST",
            body: { ...built.body, expected: expectedOf(s) },
          }),
        );
      } catch (err) {
        sent.current = null;
        if (err instanceof ApiError && err.code === "below_margin" && owner) setNeedReason(true);
        setProblem(problemOf(err, owner));
        return false;
      }
      setNeedReason(false);
      return true;
    },
  });
  const end = useMutation({
    mutationFn: async () => {
      try {
        // Read again first: an upcoming sale may have started meanwhile, and "Cancel sale" must
        // not end a running one (the server checks the list itself, not the clock).
        const now = await adminFetch<SaleAnswer>(salePath(variant.id));
        const then = openSale(s);
        const still = openSale(now.sale);
        if (
          still?.price_list_id !== then?.price_list_id ||
          still?.state !== then?.state ||
          still?.updated_at !== then?.updated_at
        ) {
          qc.setQueryData(saleKey(variant.id), now);
          throw new ApiError(409, null, "sale_changed");
        }
        apply(await adminFetch<SaleAnswer>(endPath(variant.id, now.sale), { method: "DELETE" }));
        setAsk(false);
      } catch (err) {
        setAsk(false);
        setProblem(problemOf(err, owner));
      }
    },
  });

  const set = (patch: Partial<SaleForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    setShown(null);
    setProblem(null);
    setWarning(null);
    if (mutation.isSuccess) mutation.reset();
  };
  const type = (text: string) => {
    setForm((f) => (paid === null ? f : typed(f, text, paid)));
    setShown(null);
    setProblem(null);
    setWarning(null);
    if (mutation.isSuccess) mutation.reset();
  };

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
        canEnd && open ? (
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
        {!canSave ? (
          <p className="text-body-sm text-fg-secondary">{canEnd ? SALE.endOnly : SALE.readOnly}</p>
        ) : null}

        {warning ? (
          <Alert variant="warning" live>
            {warning}
          </Alert>
        ) : null}
        {problem ? (
          <Alert
            variant={problem.kind === "changed" ? "warning" : "error"}
            live
            title={
              problem.kind === "changed"
                ? SCREEN_STATES.conflict.title
                : problem.kind === "forbidden"
                  ? SCREEN_STATES.forbidden.title
                  : PRICES.saveError.title
            }
            action={
              problem.kind === "changed" ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setProblem(null);
                    // "Load again" replaces what was typed here with the sale as it is now.
                    void reload().then((answer) => {
                      if (!answer) return;
                      const now = formOf(answer.sale);
                      setForm(now);
                      setBase(now);
                      setSeen(JSON.stringify(now));
                    });
                  }}
                >
                  {SCREEN_STATES.conflict.action}
                </Button>
              ) : null
            }
          >
            {problem.kind === "changed"
              ? SALE.changed
              : problem.kind === "forbidden"
                ? SCREEN_STATES.forbidden.body
                : problem.kind === "text"
                  ? problem.text
                  : PRICES.saveError.body}
          </Alert>
        ) : null}
        {mutation.isError ? (
          <Alert variant="error" live title={PRICES.saveError.title}>
            {PRICES.saveError.body}
          </Alert>
        ) : null}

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
                      onChange={() => set({ by })}
                      className="absolute inset-0 cursor-pointer appearance-none rounded-full opacity-0"
                    />
                    {by === "amount" ? SALE.byAmount : SALE.byPercent}
                  </label>
                ))}
              </div>
            </fieldset>
            <TextField
              ref={fields.price}
              label={form.by === "amount" ? SALE.amountField : SALE.percentField}
              value={form.by === "amount" ? form.amount : form.percent}
              onValueChange={type}
              inputMode="numeric"
              helper={
                <span aria-live="polite">
                  {[SALE.paid(formatPrice(paid!)), previewOther].filter(Boolean).join(" ")}
                </span>
              }
              error={shown && errorField(shown) === "price" ? error : null}
            />
            <div className="grid gap-3 md:grid-cols-2">
              <TextField
                ref={fields.starts}
                label={SALE.starts}
                type="datetime-local"
                value={form.starts}
                onValueChange={(starts) => set({ starts })}
                error={shown && errorField(shown) === "starts" ? error : null}
              />
              <TextField
                ref={fields.ends}
                label={SALE.ends}
                type="datetime-local"
                value={form.ends}
                onValueChange={(ends) => set({ ends })}
                error={shown && errorField(shown) === "ends" ? error : null}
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
                ref={fields.quantity}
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
            {askReason ? (
              <TextField
                label={SALE.reason}
                value={form.reason}
                onValueChange={(reason) => set({ reason })}
                maxLength={500}
              />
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
      </Modal>
    </Card>
  );
}

/** The open sale in one line, with its flash badge; says so when it does not apply now. */
function Status({ sale: s }: { sale: Sale }) {
  const open = openSale(s);
  if (!open || open.amount === null || s.paid_amount === null) {
    return <p className="text-body font-semibold text-fg-primary">{SALE.none}</p>;
  }
  const amount = formatPrice(open.amount);
  const paid = formatPrice(s.paid_amount);
  const until = open.ends_at ? formatWhen(open.ends_at) : null;
  const text =
    open.state === "upcoming"
      ? SALE.upcoming(amount, open.starts_at ? formatWhen(open.starts_at) : "", until)
      : open.flash?.sold_out
        ? SALE.soldOutNow(amount, paid, until)
        : !applies(open, s.paid_amount)
          ? SALE.notBelow(amount, paid)
          : until
            ? SALE.now(amount, paid, until)
            : SALE.nowOpenEnded(amount, paid);
  return (
    <p className="flex flex-wrap items-center gap-2 text-body font-semibold text-fg-primary">
      {text}
      {open.flash ? (
        <span className="rounded-full bg-status-warning-soft px-2 py-0.5 text-caption text-status-warning-text">
          {SALE.flashBadge}
          {open.flash.quantity ? ` · ${open.flash.quantity}` : ""}
        </span>
      ) : null}
    </p>
  );
}
