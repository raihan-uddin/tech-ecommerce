"use client";

import { Alert, Button, Checkbox, Input, Modal, Skeleton, Toggle, formatPrice } from "@technova/ui";
import { belowMinMargin, lowestAllowedPrice } from "@technova/clients/pricing-guard";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { activityKey } from "../../lib/activity.ts";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { PRICES, SCREEN_STATES } from "../../lib/messages.ts";
import {
  cardForSave,
  cardLimits,
  cardNeeded,
  cardRefused,
  costPath,
  marginAsked,
  marginRefusal,
  NO_CARD_CHOICE,
  noPrice,
  paidAfterSave,
  parseTaka,
  priceBase,
  pricingChanged,
  pricingPath,
  shopPricePath,
  suggestCard,
  type CardChoice,
  type Pricing,
  type PricingAnswer,
} from "../../lib/price.ts";
import { statusOf } from "../../lib/product.ts";
import { StatTile } from "../ui/index.ts";
import { useProduct } from "./context.ts";
import { MarginRefusal } from "./margin-refusal.tsx";
import { saleKey, saleLine, useSale } from "./sale-card.tsx";

const T = PRICES;
const LINK =
  "self-start rounded-xs text-body-sm font-medium text-brand-primary-text underline-offset-2 outline-none hover:underline focus-visible:shadow-focus disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:no-underline";

type Variant = { id: string; title?: string | null; sku: string | null };

/**
 * The B06 Basics tiles (issue 2314): cash price, card price and, for `cost.view`, cost and margin
 * of every variant; one row per variant when there are several. Hidden without `prices.view`.
 */
export function PriceTiles() {
  const { product, rights } = useProduct();
  if (!rights.price.view) return null;
  const variants = product.variants ?? [];
  const published = statusOf(product.status) === "published";
  return (
    <div role="group" aria-label={T.label} className="flex flex-col gap-4">
      {variants.length === 0 ? (
        <p className="text-body text-fg-secondary">{T.noVariants}</p>
      ) : (
        variants.map((v) => (
          <VariantPrices
            key={v.id}
            variant={v}
            title={variants.length > 1 ? T.variant(v.title || T.untitled, v.sku) : null}
            published={published}
          />
        ))
      )}
      {rights.price.card ? null : <p className="text-body-sm text-fg-secondary">{T.readOnly}</p>}
    </div>
  );
}

type Editing = "cash" | "card" | "cost" | null;

function VariantPrices({
  variant,
  title,
  published,
}: {
  variant: Variant;
  title: string | null;
  published: boolean;
}) {
  const { product, rights } = useProduct();
  const r = rights.price;
  const qc = useQueryClient();
  const key = ["variant-pricing", variant.id];
  const query = useQuery({
    queryKey: key,
    queryFn: () => adminFetch<PricingAnswer>(pricingPath(variant.id)),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  // The sale line under the cash price, from the Sale card's query (issue 2390).
  const sale = useSale(variant.id, r.view);
  const onSale = sale.data ? saleLine(sale.data.sale) : null;
  const [editing, setEditing] = useState<Editing>(null);
  const [saved, setSaved] = useState(false);
  const [ask, setAsk] = useState<"on" | "off" | null>(null);
  // While a save runs nothing else opens and its form stays: the answer closes what is open, and a
  // failure is said in the form.
  const [saving, setSaving] = useState(false);
  // After a save or Cancel, focus goes back to the tile's "Change" button.
  const changeButtons = useRef<Partial<Record<Exclude<Editing, null>, HTMLButtonElement | null>>>(
    {},
  );
  const [focusBack, setFocusBack] = useState<Editing>(null);
  useEffect(() => {
    if (!focusBack) return;
    changeButtons.current[focusBack]?.focus();
    setFocusBack(null);
  }, [focusBack]);
  const name = title;

  if (query.isPending || (query.isError && query.isFetching)) {
    return (
      <VariantBlock title={title}>
        <p className="sr-only" role="status">
          {T.loading}
        </p>
        <div className="grid gap-3 md:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-16 rounded-lg" />
          ))}
        </div>
      </VariantBlock>
    );
  }
  if (query.isError) {
    const forbidden = query.error instanceof ApiError && query.error.state === "forbidden";
    return (
      <VariantBlock title={title}>
        <Alert
          variant="error"
          live
          title={forbidden ? SCREEN_STATES.forbidden.title : T.loadError}
          action={
            forbidden ? null : (
              <Button variant="secondary" onClick={() => void query.refetch()}>
                {T.retry}
              </Button>
            )
          }
        >
          {forbidden ? SCREEN_STATES.forbidden.body : SCREEN_STATES.error.body}
        </Alert>
      </VariantBlock>
    );
  }

  const p = query.data.pricing;
  // The Sale card reads the price customers pay and the margin: it follows every price read and
  // write here (review of #2412).
  const saleFollows = () => void qc.invalidateQueries({ queryKey: saleKey(variant.id) });
  const reload = async () => {
    saleFollows();
    await query.refetch();
  };
  /**
   * Every save first reads the prices again: when they differ from what the tiles show, it stops
   * with "changed meanwhile" and writes nothing. The answer fills the tiles.
   */
  const commit: Commit = async (write) => {
    const now = await adminFetch<PricingAnswer>(pricingPath(variant.id));
    if (pricingChanged(p, now.pricing)) throw new ApiError(409);
    await write().then(async (answer) => {
      saleFollows();
      void qc.invalidateQueries({ queryKey: activityKey(product.id) });
      qc.setQueryData(key, answer ?? (await adminFetch<PricingAnswer>(pricingPath(variant.id))));
      // The quantity prices card checks its rows against the price of one piece (#2366).
      void qc.invalidateQueries({ queryKey: ["variant-quantity-prices", variant.id] });
    });
  };
  const done = (which: Editing = editing) => {
    // With the rest, so the button that gets the focus back can take it.
    setSaving(false);
    setEditing(null);
    setAsk(null);
    setSaved(true);
    setFocusBack(which);
  };
  const cancel = () => {
    setFocusBack(editing);
    setEditing(null);
  };
  const start = (which: Editing) => {
    setSaved(false);
    setEditing(which);
  };

  const cost = r.costView && typeof p.cost_amount === "number" ? p.cost_amount : null;
  const low =
    cost !== null && typeof p.min_margin_pct === "number"
      ? {
          pct: p.min_margin_pct,
          lowest: lowestAllowedPrice(cost, p.min_margin_pct),
          below: (value: number) => belowMinMargin(value, cost, p.min_margin_pct),
        }
      : undefined;

  const cash = p.call_for_price
    ? T.callForPrice
    : p.amount === null
      ? T.none
      : formatPrice(p.amount);
  const card = p.card_amount === null ? T.none : formatPrice(p.card_amount);
  const costText =
    cost === null
      ? T.none
      : typeof p.margin_pct === "number"
        ? `${formatPrice(cost)} · ${T.margin(p.margin_pct)}`
        : formatPrice(cost);

  return (
    <VariantBlock title={title}>
      <div className={`grid grid-cols-2 gap-3 ${r.costView ? "md:grid-cols-3" : ""}`}>
        <Tile
          label={T.cash}
          value={cash}
          hint={onSale ?? undefined}
          unset={!p.call_for_price && p.amount === null}
          change={r.shop && !p.call_for_price ? () => start("cash") : undefined}
          changeLabel={T.changeLabel(T.cash, name)}
          disabled={saving}
          buttonRef={(b) => {
            changeButtons.current.cash = b;
          }}
        />
        <Tile
          label={T.card}
          value={card}
          unset={p.card_amount === null}
          change={r.card && !p.call_for_price ? () => start("card") : undefined}
          changeLabel={T.changeLabel(T.card, name)}
          disabled={saving}
          buttonRef={(b) => {
            changeButtons.current.card = b;
          }}
        />
        {r.costView ? (
          <Tile
            label={T.costMargin}
            value={costText}
            unset={cost === null}
            hint={T.costMarginHelp}
            // "৳1,04,200 · margin 12.1%" needs the whole row on a phone.
            className="col-span-2 md:col-span-1"
            change={r.costEdit ? () => start("cost") : undefined}
            changeLabel={T.changeLabel(T.cost, name)}
            disabled={saving}
            buttonRef={(b) => {
              changeButtons.current.cost = b;
            }}
          />
        ) : null}
      </div>

      {noPrice(published, p) ? (
        <Alert variant="error" live>
          {T.noPrice}
        </Alert>
      ) : null}
      {p.region_amount !== null ? (
        <Alert variant="info">
          {T.region(
            formatPrice(p.region_amount),
            p.shop_amount === null ? null : formatPrice(p.shop_amount),
          )}
        </Alert>
      ) : null}

      {r.shop ? (
        <div className="flex flex-col gap-0.5">
          <Toggle
            label={T.callForPrice}
            checked={p.call_for_price}
            disabled={saving}
            onChange={(e) => {
              setSaved(false);
              setEditing(null);
              setAsk(e.target.checked ? "on" : "off");
            }}
            aria-describedby={`cfp-${variant.id}-help`}
          />
          <p id={`cfp-${variant.id}-help`} className="pl-12 text-caption text-fg-muted">
            {T.cfp.help}
          </p>
        </div>
      ) : null}

      {editing === "cash" ? (
        <CashForm
          pricing={p}
          low={low}
          commit={commit}
          reload={reload}
          onSaving={setSaving}
          onDone={() => done()}
          onCancel={cancel}
          variantId={variant.id}
        />
      ) : null}
      {editing === "card" ? (
        <AmountForm
          label={T.cardField}
          helper={
            p.amount === null
              ? T.cardNeedsCash
              : `${T.cardHelp} ${T.cardLimits(
                  formatPrice(cardLimits(p.amount).min),
                  formatPrice(cardLimits(p.amount).max),
                )}`
          }
          initial={p.card_amount === null ? "" : String(p.card_amount)}
          parse={(text) => {
            const v = parseTaka(text);
            if (v === null) return { value: null };
            if (v === "invalid" || cardRefused(v, p.amount)) {
              return {
                error:
                  p.amount === null
                    ? T.cardNeedsCash
                    : T.cardInvalid(
                        formatPrice(cardLimits(p.amount).min),
                        formatPrice(cardLimits(p.amount).max),
                      ),
              };
            }
            return { value: v };
          }}
          submit={(value) =>
            commit(() =>
              adminFetch<PricingAnswer>(pricingPath(variant.id), {
                method: "POST",
                body: { card_amount: value, call_for_price: false },
              }),
            )
          }
          reload={reload}
          onSaving={setSaving}
          onDone={() => done()}
          onCancel={cancel}
        />
      ) : null}
      {editing === "cost" ? (
        <AmountForm
          label={T.costField}
          helper={T.costHelp}
          initial={cost === null ? "" : String(cost)}
          parse={(text) => {
            const v = parseTaka(text);
            return v === null || v === "invalid" ? { error: T.costInvalid } : { value: v };
          }}
          submit={(value) =>
            commit(async () => {
              await adminFetch(costPath(variant.id), {
                method: "POST",
                body: { cost_amount: value },
              });
              return null;
            })
          }
          reload={reload}
          onSaving={setSaving}
          onDone={() => done()}
          onCancel={cancel}
        />
      ) : null}

      <p role="status" className="text-body-sm text-status-success-text">
        {saved ? T.saved : ""}
      </p>

      <CallForPriceDialogs
        ask={ask}
        pricing={p}
        variantId={variant.id}
        low={low}
        commit={commit}
        reload={reload}
        saving={saving}
        onSaving={setSaving}
        onDone={done}
        onClose={() => setAsk(null)}
      />
    </VariantBlock>
  );
}

function VariantBlock({ title, children }: { title: string | null; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      {title ? <h3 className="text-body font-semibold text-fg-primary">{title}</h3> : null}
      {children}
    </div>
  );
}

/** A B06 stat tile (149:2625) with its "Change" link; an unset price shows muted. */
function Tile({
  label,
  value,
  unset,
  change,
  changeLabel,
  disabled,
  buttonRef,
  className,
  hint,
}: {
  label: string;
  value: string;
  unset: boolean;
  className?: string;
  hint?: string;
  change: (() => void) | undefined;
  changeLabel: string;
  disabled: boolean;
  buttonRef: (button: HTMLButtonElement | null) => void;
}) {
  return (
    <StatTile
      label={label}
      value={value}
      hint={hint}
      tone={unset ? "muted" : "normal"}
      className={className}
    >
      {change ? (
        <button
          ref={buttonRef}
          type="button"
          className={LINK}
          onClick={change}
          disabled={disabled}
          aria-label={changeLabel}
        >
          {T.change}
        </button>
      ) : null}
    </StatTile>
  );
}

type Commit = (write: () => Promise<PricingAnswer | null>) => Promise<void>;
/** The minimum margin of this variant; only for `cost.view`, with a cost price. */
type Low = { pct: number; lowest: number; below: (value: number) => boolean } | undefined;

/**
 * The cash price: "Price BDT" through the server's shop-price route (R1-5). When the new price no
 * longer fits the card price, a new card price (or none) is saved with it (issue 2355).
 */
function CashForm({
  pricing: p,
  low,
  commit,
  reload,
  onSaving,
  onDone,
  onCancel,
  variantId,
}: {
  pricing: Pricing;
  low: Low;
  commit: Commit;
  reload: () => Promise<void>;
  onSaving: (saving: boolean) => void;
  onDone: () => void;
  onCancel: () => void;
  variantId: string;
}) {
  const [removeRegion, setRemoveRegion] = useState(true);
  const [card, setCard] = useState<CardChoice>(NO_CARD_CHOICE);
  const regionSent = p.region_amount !== null && removeRegion;
  const willPay = (amount: number | null) =>
    amount === null ? null : paidAfterSave(p.region_amount, regionSent, amount);
  return (
    <AmountForm
      label={T.newPrice}
      helper={T.priceHelp}
      initial={p.shop_amount === null ? "" : String(p.shop_amount)}
      parse={parsePrice}
      low={low}
      ready={(amount) => cardReady(p, willPay(amount), card)}
      cardRule={(amount) => cardInSave(p, willPay(amount))}
      // A new price brings a new suggestion: a card price typed for the old one goes.
      onText={() => setCard(NO_CARD_CHOICE)}
      submit={(amount, reason) =>
        commit(() =>
          adminFetch<PricingAnswer>(shopPricePath(variantId), {
            method: "POST",
            body: {
              amount,
              ...(reason ? { below_margin_reason: reason } : {}),
              remove_region: regionSent,
              ...cardBody(p, willPay(amount), card),
              expected: priceBase(p),
            },
          }),
        )
      }
      reload={reload}
      onSaving={onSaving}
      onDone={onDone}
      onCancel={onCancel}
    >
      {(amount) => (
        <>
          {p.region_amount !== null ? (
            <Checkbox
              label={T.removeRegion}
              checked={removeRegion}
              onChange={(e) => setRemoveRegion(e.target.checked)}
            />
          ) : null}
          <CardFix
            pricing={p}
            willPay={willPay(amount)}
            choice={card}
            onChange={setCard}
            id={`cash-card-${variantId}`}
          />
        </>
      )}
    </AmountForm>
  );
}

/** Whether the card part of a save is ready: no card price needed, or one that fits. */
function cardReady(p: Pricing, willPay: number | null, choice: CardChoice): boolean {
  return willPay === null || cardForSave(p, willPay, choice) !== "invalid";
}

/** Whether a save with this price sends or needs a card price: its 400 is then the card rule. */
function cardInSave(p: Pricing, willPay: number | null): boolean {
  return willPay !== null && p.card_amount !== null && cardNeeded(p.card_amount, p.amount, willPay);
}

/** `card_amount` for the save's body, only when the current card price no longer fits. */
function cardBody(p: Pricing, willPay: number | null, choice: CardChoice) {
  if (willPay === null) return {};
  const card = cardForSave(p, willPay, choice);
  return card === undefined || card === "invalid" ? {} : { card_amount: card };
}

/**
 * The card price that goes with a new price when the current one no longer fits it (owner,
 * 1 Jan 2027: change both together): prefilled with the same markup, or removed instead.
 */
function CardFix({
  pricing: p,
  willPay,
  choice,
  onChange,
  id,
}: {
  pricing: Pricing;
  willPay: number | null;
  choice: CardChoice;
  onChange: (choice: CardChoice) => void;
  id: string;
}) {
  const card = p.card_amount;
  if (willPay === null || card === null || !cardNeeded(card, p.amount, willPay)) return null;
  const { min, max } = cardLimits(willPay);
  const invalid = cardForSave(p, willPay, choice) === "invalid";
  return (
    <div className="flex flex-col gap-3 rounded-lg bg-surface-page p-3">
      <p className="text-body-sm text-fg-primary">
        {T.cardFix.note(formatPrice(card), formatPrice(min), formatPrice(max))}
      </p>
      <Input
        id={id}
        label={T.cardFix.label}
        inputMode="numeric"
        autoComplete="off"
        value={choice.remove ? "" : (choice.text ?? String(suggestCard(card, p.amount, willPay)))}
        placeholder={choice.remove ? T.cardFix.removed : undefined}
        disabled={choice.remove}
        helper={T.cardLimits(formatPrice(min), formatPrice(max))}
        error={invalid ? T.cardFix.invalid(formatPrice(min), formatPrice(max)) : undefined}
        onChange={(e) => onChange({ ...choice, text: e.target.value })}
      />
      <Checkbox
        label={T.cardFix.remove}
        checked={choice.remove}
        onChange={(e) => onChange({ ...choice, remove: e.target.checked })}
      />
    </div>
  );
}

function parsePrice(text: string): { value: number } | { error: string } {
  const v = parseTaka(text);
  return typeof v === "number" && v > 0 ? { value: v } : { error: T.priceInvalid };
}

/**
 * Call for price. On: asks first, since the cash and card price are deleted. Off: asks for the new
 * cash price in the same step, so a published product is not left without a price.
 */
function CallForPriceDialogs({
  ask,
  pricing: p,
  variantId,
  low,
  commit,
  reload,
  saving,
  onSaving,
  onDone,
  onClose,
}: {
  ask: "on" | "off" | null;
  pricing: Pricing;
  variantId: string;
  low: Low;
  commit: Commit;
  reload: () => Promise<void>;
  saving: boolean;
  onSaving: (saving: boolean) => void;
  onDone: (which?: Editing) => void;
  onClose: () => void;
}) {
  const on = useMutation({
    mutationFn: () =>
      commit(() =>
        adminFetch<PricingAnswer>(pricingPath(variantId), {
          method: "POST",
          // A card price needs a cash price, so it goes too.
          body: { card_amount: null, call_for_price: true },
        }),
      ),
    // Offline it fails at once: a save that waits would hold the whole row.
    networkMode: "always",
    onMutate: () => onSaving(true),
    onSettled: () => onSaving(false),
    onSuccess: () => onDone(null),
  });
  const offField = useRef<HTMLInputElement>(null);
  const [card, setCard] = useState<CardChoice>(NO_CARD_CHOICE);
  const willPay = (amount: number | null) =>
    amount === null ? null : paidAfterSave(p.region_amount, false, amount);
  const close = () => {
    if (saving) return;
    on.reset();
    setCard(NO_CARD_CHOICE);
    onClose();
  };
  return (
    <>
      <Modal
        open={ask === "on"}
        onClose={close}
        title={T.cfp.onTitle}
        closeLabel={T.cancel}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={close} disabled={saving}>
              {T.tooLow.back}
            </Button>
            <Button loading={on.isPending} onClick={() => on.mutate()}>
              {T.cfp.onConfirm}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3">
          <p className="text-body text-fg-primary">
            {T.cfp.onBody(p.amount === null ? null : formatPrice(p.amount), p.special_prices)}
          </p>
          {on.error ? (
            <SaveError
              error={on.error}
              onRetry={() => on.mutate()}
              onReload={async () => {
                await reload();
                on.reset();
              }}
            />
          ) : null}
        </div>
      </Modal>
      <Modal
        open={ask === "off"}
        onClose={close}
        title={T.cfp.offTitle}
        closeLabel={T.cancel}
        initialFocus={offField}
      >
        <div className="flex flex-col gap-3">
          <p className="text-body text-fg-primary">{T.cfp.offBody}</p>
          <AmountForm
            label={T.newPrice}
            helper={T.priceHelp}
            initial=""
            parse={parsePrice}
            low={low}
            submitLabel={T.cfp.offConfirm}
            fieldRef={offField}
            ready={(amount) => cardReady(p, willPay(amount), card)}
            cardRule={(amount) => cardInSave(p, willPay(amount))}
            onText={() => setCard(NO_CARD_CHOICE)}
            // One save: call for price goes off only together with the new price (issue 2350).
            submit={(amount, reason) =>
              commit(() =>
                adminFetch<PricingAnswer>(shopPricePath(variantId), {
                  method: "POST",
                  body: {
                    amount,
                    ...(reason ? { below_margin_reason: reason } : {}),
                    remove_region: false,
                    call_for_price: false,
                    ...cardBody(p, willPay(amount), card),
                    expected: priceBase(p),
                  },
                }),
              )
            }
            reload={reload}
            onSaving={onSaving}
            onDone={() => {
              setCard(NO_CARD_CHOICE);
              onDone("cash");
            }}
            onCancel={close}
          >
            {(amount) => (
              <CardFix
                pricing={p}
                willPay={willPay(amount)}
                choice={card}
                onChange={setCard}
                id={`off-card-${variantId}`}
              />
            )}
          </AmountForm>
        </div>
      </Modal>
    </>
  );
}

/**
 * One amount field with Save and Cancel; Enter saves. Plain checks first, then (for a price and
 * `cost.view` roles, without a minimum margin) the warning below cost, then the save. With a
 * minimum margin the server decides, and the Owner goes on with a reason (issue 2435). A failed
 * save keeps the input.
 */
function AmountForm({
  label,
  helper,
  initial,
  parse,
  low,
  ready,
  cardRule,
  onText,
  submit,
  submitLabel = T.save,
  fieldRef,
  reload,
  onSaving,
  onDone,
  onCancel,
  children,
}: {
  label: string;
  helper: string;
  initial: string;
  parse: (text: string) => { value: number | null } | { error: string };
  low?: Low;
  /** False while another part of the form still needs a fix (the card price): Save waits. */
  ready?: (value: number | null) => boolean;
  /** Whether a 400 on a save of this amount is the card-price rule: our own text then. */
  cardRule?: (value: number | null) => boolean;
  /** Called when the amount is typed anew. */
  onText?: () => void;
  submit: (value: number | null, reason?: string) => Promise<void>;
  submitLabel?: string;
  /** The field, for a dialog that focuses it first. */
  fieldRef?: RefObject<HTMLInputElement | null>;
  reload: () => Promise<void>;
  onSaving: (saving: boolean) => void;
  onDone: () => void;
  onCancel: () => void;
  /** More fields under the amount; a function gets the amount typed (null while not valid). */
  children?: ReactNode | ((value: number | null) => ReactNode);
}) {
  const [text, setText] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const { rights } = useProduct();
  const [ask, setAsk] = useState(false);
  const [reason, setReason] = useState("");
  const ownField = useRef<HTMLInputElement>(null);
  const field = fieldRef ?? ownField;
  const mutation = useMutation({
    mutationFn: ({ value, reason }: { value: number | null; reason?: string }) =>
      submit(value, reason),
    // Offline it fails at once: a save that waits would hold the whole row.
    networkMode: "always",
    onMutate: () => onSaving(true),
    onSettled: () => {
      sending.current = false;
      onSaving(false);
    },
    onSuccess: onDone,
  });
  // Set at once: two presses in one moment both come before the screen knows a save runs.
  const sending = useRef(false);
  const send = (save: { value: number | null; reason?: string }) => {
    if (sending.current) return;
    sending.current = true;
    mutation.mutate(save);
  };
  const refused = marginRefusal(mutation.error) !== null;
  const asked = marginAsked(mutation);
  const parsedNow = parse(text);
  const typed = "error" in parsedNow ? null : parsedNow.value;
  const isReady = ready ? ready(typed) : true;

  function go(confirmed: boolean) {
    if (sending.current) return;
    const parsed = parse(text);
    if ("error" in parsed) {
      setError(parsed.error);
      field.current?.focus();
      return;
    }
    if (!isReady) return;
    if (!confirmed && low?.pct === 0 && parsed.value !== null && low.below(parsed.value)) {
      setAsk(true);
      return;
    }
    setAsk(false);
    send({ value: parsed.value });
    // "Save anyway" and Retry go away now: the focus goes to the field, which stays.
    if (confirmed) field.current?.focus();
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        go(false);
      }}
      className="flex flex-col gap-3 rounded-lg border border-line-default p-4"
    >
      <Input
        ref={field}
        label={label}
        value={text}
        inputMode="numeric"
        autoComplete="off"
        autoFocus
        // Typing would let go of the save that runs: its failure would never be said.
        readOnly={mutation.isPending}
        onChange={(e) => {
          setText(e.target.value);
          onText?.();
          setError(null);
          setAsk(false);
          // A new value goes through the checks again, the margin warning too.
          mutation.reset();
        }}
        helper={helper}
        error={error ?? undefined}
      />
      {typeof children === "function" ? children(typed) : children}
      {ask && low ? (
        <Alert
          variant="warning"
          live
          title={T.tooLow.title}
          action={
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => setAsk(false)}>
                {T.tooLow.back}
              </Button>
              <Button onClick={() => go(true)}>{T.tooLow.confirm}</Button>
            </div>
          }
        >
          {T.tooLow.body(low.pct, formatPrice(low.lowest))}
        </Alert>
      ) : null}
      {mutation.error && !refused ? (
        <SaveError
          error={mutation.error}
          cardRule={cardRule ? cardRule(mutation.variables?.value ?? null) : false}
          // With the reason on the screen, its own button saves again.
          onRetry={asked ? undefined : () => go(true)}
          onReload={async () => {
            await reload();
            mutation.reset();
          }}
        />
      ) : null}
      {asked ? (
        <MarginRefusal
          code={asked}
          owner={rights.owner === true}
          lowest={low ? formatPrice(low.lowest) : null}
          reason={reason}
          onReason={setReason}
          saving={mutation.isPending}
          onBack={() => {
            mutation.reset();
            field.current?.focus();
          }}
          onSave={(why) => send({ value: mutation.variables!.value, reason: why })}
        />
      ) : null}
      {ask || asked ? null : (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" loading={mutation.isPending} disabled={!isReady}>
            {mutation.isPending ? T.saving : submitLabel}
          </Button>
          <Button variant="ghost" onClick={onCancel} disabled={mutation.isPending}>
            {T.cancel}
          </Button>
        </div>
      )}
    </form>
  );
}

/** A refused or failed save: "changed meanwhile" (Load again), no right, or Retry. */
function SaveError({
  error,
  cardRule = false,
  onRetry,
  onReload,
}: {
  error: Error;
  /** A 400 is the card-price rule (the server's own text is never shown). */
  cardRule?: boolean;
  /** Left out where another button on the screen saves again. */
  onRetry?: (() => void) | undefined;
  onReload: () => Promise<void>;
}) {
  const state = error instanceof ApiError ? error.state : "error";
  if (cardRule && error instanceof ApiError && error.status === 400) {
    return (
      <Alert
        variant="error"
        live
        title={T.saveError.title}
        action={
          <Button variant="secondary" onClick={() => void onReload()}>
            {SCREEN_STATES.conflict.action}
          </Button>
        }
      >
        {T.cardFix.refused}
      </Alert>
    );
  }
  // The page is already leaving for the sign-in page.
  if (state === "session") return null;
  if (state === "conflict") {
    return (
      <Alert
        variant="warning"
        live
        title={SCREEN_STATES.conflict.title}
        action={
          <Button variant="secondary" onClick={() => void onReload()}>
            {SCREEN_STATES.conflict.action}
          </Button>
        }
      >
        {SCREEN_STATES.conflict.body}
      </Alert>
    );
  }
  if (state === "forbidden") {
    return (
      <Alert variant="error" live title={SCREEN_STATES.forbidden.title}>
        {SCREEN_STATES.forbidden.body}
      </Alert>
    );
  }
  return (
    <Alert
      variant="error"
      live
      title={T.saveError.title}
      action={
        onRetry ? (
          <Button variant="secondary" onClick={onRetry}>
            {T.retry}
          </Button>
        ) : null
      }
    >
      {T.saveError.body}
    </Alert>
  );
}
