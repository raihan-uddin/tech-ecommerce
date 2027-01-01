"use client";

import { Alert, Button, cx, formatPrice, Modal, Skeleton, Toggle } from "@technova/ui";
import { belowMinMargin } from "@technova/clients/pricing-guard";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useReducer, useRef, useState } from "react";
import { activityKey } from "../../lib/activity.ts";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { PRICES, SALE, SCREEN_STATES } from "../../lib/messages.ts";
import {
  applies,
  endPath,
  errorField,
  formatWhen,
  formDirty,
  openSale,
  percentFromAmount,
  saleBody,
  saleNow,
  salePath,
  typed,
  typedAmount,
  type Sale,
  type SaleAnswer,
  type SaleForm,
  type SaleFormError,
  editorOf,
  editorStep,
  shownValue,
  switched,
  type Editor,
  type EditorEvent,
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
      reload={async () => {
        const r = await query.refetch();
        return r.isError ? undefined : r.data;
      }}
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
  const { product } = useProduct();
  const activityFollows = () => void qc.invalidateQueries({ queryKey: activityKey(product.id) });
  const paid = s.paid_amount;
  const [editor, dispatch] = useReducer(
    (e: Editor, ev: EditorEvent) => editorStep(e, ev, paid),
    s,
    editorOf,
  );
  const { form, base } = editor;
  const [shown, setShown] = useState<SaleFormError | null>(null);
  const [ask, setAsk] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [needReason, setNeedReason] = useState(false);
  const [warned, setWarned] = useState(false);
  const fields = {
    price: useRef<HTMLInputElement>(null),
    starts: useRef<HTMLInputElement>(null),
    ends: useRef<HTMLInputElement>(null),
    quantity: useRef<HTMLInputElement>(null),
    reason: useRef<HTMLInputElement>(null),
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

  const mutation = useMutation({
    // Offline it fails at once, instead of waiting and then saving by itself.
    networkMode: "always",
    mutationFn: async () => {
      const built = paid === null ? null : saleBody(form, paid, new Date(), askReason);
      if (!built || "error" in built) {
        const error = built && "error" in built ? built.error : "price";
        setShown(error);
        fields[errorField(error)].current?.focus();
        return false;
      }
      const sent = form;
      let answer: SaleAnswer;
      try {
        answer = await adminFetch<SaleAnswer>(salePath(variant.id), {
          method: "POST",
          body: { ...built.body, expected: editor.expected },
        });
      } catch (err) {
        if (err instanceof ApiError && err.code === "below_margin" && owner) setNeedReason(true);
        setProblem(problemOf(err, owner));
        // A read that came during the save now goes to the editor.
        const latest = qc.getQueryData<SaleAnswer>(saleKey(variant.id));
        if (latest) dispatch({ type: "read", sale: latest.sale });
        // A 400: the price customers pay may have changed elsewhere. Read the sale again (what
        // was typed stays), so the card shows the price the server checked against.
        if (err instanceof ApiError && err.status === 400) {
          void qc.invalidateQueries({ queryKey: saleKey(variant.id) });
        }
        return false;
      }
      // A read still running began before the save: its older answer must not follow this one.
      await qc.cancelQueries({ queryKey: saleKey(variant.id) });
      // The answer fills the form only now, on success, and only where nothing was typed since.
      dispatch({ type: "saved", sale: answer.sale, sent });
      setWarned(Boolean(answer.warning));
      setNeedReason(false);
      qc.setQueryData(saleKey(variant.id), answer);
      activityFollows();
      return true;
    },
  });
  const end = useMutation({
    networkMode: "always",
    mutationFn: async () => {
      try {
        // Read again first: an upcoming sale may have started meanwhile, and "Cancel sale" must
        // not end a running one (the server checks the list, not the clock).
        const now = await adminFetch<SaleAnswer>(salePath(variant.id));
        const then = openSale(s);
        const still = openSale(now.sale);
        if (still?.state !== then?.state) {
          qc.setQueryData(saleKey(variant.id), now);
          throw new ApiError(409, null, "sale_changed");
        }
        const answer = await adminFetch<SaleAnswer>(endPath(variant.id, editor.expected), {
          method: "DELETE",
        });
        await qc.cancelQueries({ queryKey: saleKey(variant.id) });
        dispatch({ type: "filled", sale: answer.sale });
        qc.setQueryData(saleKey(variant.id), answer);
        activityFollows();
        setAsk(false);
      } catch (err) {
        setAsk(false);
        setProblem(problemOf(err, owner));
      }
    },
  });

  // A read of the sale (another card's save, a refetch) goes to the editor, but not while this
  // card's own save runs: its answer decides then.
  const [seen, setSeen] = useState(s);
  if (seen !== s) {
    setSeen(s);
    if (!mutation.isPending) dispatch({ type: "read", sale: s });
  }

  const input = (next: SaleForm) => {
    dispatch({ type: "input", form: next });
    setShown(null);
    setProblem(null);
    setWarned(false);
    if (mutation.isSuccess) mutation.reset();
  };
  const set = (patch: Partial<SaleForm>) => input({ ...form, ...patch });
  const type = (text: string) => input(typed(form, text));
  const loadAgain = async () => {
    const answer = await reload();
    // A failed read keeps what was typed and the alert.
    if (!answer) return;
    setProblem(null);
    dispatch({ type: "filled", sale: answer.sale });
  };
  const changed = editor.changed || problem?.kind === "changed";

  const previewOther =
    amount !== null && paid && amount < paid
      ? form.by === "percent"
        ? SALE.isAmount(formatPrice(amount))
        : SALE.isPercent(percentFromAmount(paid, amount))
      : null;
  const error = shown ? (SALE.errors[shown] ?? null) : null;
  // The price field's error follows the tab shown (95% typed, then ৳ shown: "enter the price").
  const priceError =
    shown === "percent" && form.by === "amount"
      ? SALE.errors.price
      : shown === "price" && form.by === "percent"
        ? SALE.errors.percent
        : error;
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
        <Status sale={s} advice={canSave ? "change" : canEnd ? "end" : null} />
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

        {/* The advice to give a price is for those who may set a sale. */}
        {canSave && s.call_for_price ? <Alert variant="info">{SALE.callForPrice}</Alert> : null}
        {canSave && !s.call_for_price && paid === null ? (
          <Alert variant="info">{SALE.noPrice}</Alert>
        ) : null}
        {!canSave ? (
          <p className="text-body-sm text-fg-secondary">{canEnd ? SALE.endOnly : SALE.readOnly}</p>
        ) : null}

        {warned ? (
          <Alert variant="warning" live>
            {SALE.soldOutCheckLater}
          </Alert>
        ) : null}
        {changed ? (
          <Alert
            variant="warning"
            live
            title={SCREEN_STATES.conflict.title}
            action={
              <Button variant="secondary" onClick={() => void loadAgain()}>
                {SCREEN_STATES.conflict.action}
              </Button>
            }
          >
            {SALE.changed}
          </Alert>
        ) : problem ? (
          <Alert
            variant="error"
            live
            title={
              problem.kind === "forbidden" ? SCREEN_STATES.forbidden.title : PRICES.saveError.title
            }
          >
            {problem.kind === "forbidden"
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
                      onChange={() => input(switched(form, by))}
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
              value={shownValue(form, paid)}
              onValueChange={type}
              inputMode="numeric"
              helper={
                <span aria-live="polite">
                  {[SALE.normal(formatPrice(paid!)), previewOther].filter(Boolean).join(" ")}
                </span>
              }
              error={shown && errorField(shown) === "price" ? priceError : null}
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
                ref={fields.reason}
                label={SALE.reason}
                value={form.reason}
                onValueChange={(reason) => set({ reason })}
                maxLength={500}
                error={shown === "reason" ? error : null}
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
          {dirty ? ` ${SALE.endDropsInput}` : ""}
        </p>
      </Modal>
    </Card>
  );
}

/** The open sale in one line, with its flash badge; says so when it does not apply now. */
function Status({ sale: s, advice }: { sale: Sale; advice: "change" | "end" | null }) {
  const open = openSale(s);
  if (!open || open.amount === null || s.paid_amount === null) {
    return <p className="text-body font-semibold text-fg-primary">{SALE.none}</p>;
  }
  const amount = formatPrice(open.amount);
  const paid = formatPrice(s.paid_amount);
  const until = open.ends_at ? formatWhen(open.ends_at) : null;
  // What customers pay now: this sale, or a campaign that is cheaper (issue 2437).
  const live = saleNow(s);
  const pay = live ? formatPrice(live.amount!) : paid;
  // The line names the campaign's price: the own sale's badge beside it would be wrong.
  const campaign = open.state === "current" && !!live && live.price_list_id !== open.price_list_id;
  const text =
    open.state === "upcoming"
      ? SALE.upcoming(amount, open.starts_at ? formatWhen(open.starts_at) : "", until)
      : open.flash?.sold_out
        ? SALE.soldOutNow(amount, pay, until)
        : !applies(open, s.paid_amount)
          ? SALE.notBelow(amount, paid, live ? pay : null, advice)
          : campaign
            ? SALE.campaignLower(saleLine(s)!, amount)
            : saleLine(s);
  return (
    <p className="flex flex-wrap items-center gap-2 text-body font-semibold text-fg-primary">
      {text}
      {open.flash && !campaign ? (
        <span className="rounded-full bg-status-warning-soft px-2 py-0.5 text-caption text-status-warning-text">
          {SALE.flashBadge}
          {open.flash.quantity ? ` · ${open.flash.quantity}` : ""}
        </span>
      ) : null}
    </p>
  );
}
