"use client";

import { Alert, Button, Checkbox, Input, Modal, Skeleton, Toggle, formatPrice } from "@technova/ui";
import { belowMinMargin, lowestAllowedPrice } from "@technova/clients/pricing-guard";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { PRICES, SCREEN_STATES } from "../../lib/messages.ts";
import {
  cardLimits,
  cardRefused,
  costPath,
  noPrice,
  parseTaka,
  pricingChanged,
  pricingPath,
  shopPricePath,
  type Pricing,
  type PricingAnswer,
} from "../../lib/price.ts";
import { statusOf } from "../../lib/product.ts";
import { useProduct } from "./context.ts";

const T = PRICES;
const TILE = "flex min-w-0 flex-col gap-1 rounded-lg bg-surface-page p-3";
const LINK =
  "self-start rounded-xs text-body-sm font-medium text-brand-primary-text underline-offset-2 outline-none hover:underline focus-visible:shadow-focus";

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
  const { rights } = useProduct();
  const r = rights.price;
  const qc = useQueryClient();
  const key = ["variant-pricing", variant.id];
  const query = useQuery({
    queryKey: key,
    queryFn: () => adminFetch<PricingAnswer>(pricingPath(variant.id)),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const [editing, setEditing] = useState<Editing>(null);
  const [saved, setSaved] = useState(false);
  const [ask, setAsk] = useState<"on" | "off" | null>(null);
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
  const reload = async () => {
    await query.refetch();
  };
  /**
   * Every save first reads the prices again: when they differ from what the tiles show, it stops
   * with "changed meanwhile" and writes nothing. The answer fills the tiles.
   */
  const commit: Commit = async (write, check = true) => {
    if (check) {
      const now = await adminFetch<PricingAnswer>(pricingPath(variant.id));
      if (pricingChanged(p, now.pricing)) throw new ApiError(409);
    }
    await write().then(async (answer) => {
      qc.setQueryData(key, answer ?? (await adminFetch<PricingAnswer>(pricingPath(variant.id))));
    });
  };
  const done = (which: Editing = editing) => {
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
  const warnLow =
    cost !== null && typeof p.min_margin_pct === "number"
      ? (value: number) =>
          belowMinMargin(value, cost, p.min_margin_pct)
            ? { pct: p.min_margin_pct!, lowest: lowestAllowedPrice(cost, p.min_margin_pct) }
            : null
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
      <div className={`grid gap-3 ${r.costView ? "md:grid-cols-3" : "md:grid-cols-2"}`}>
        <Tile
          label={T.cash}
          value={cash}
          change={r.shop && !p.call_for_price ? () => start("cash") : undefined}
          changeLabel={T.changeLabel(T.cash, name)}
          buttonRef={(b) => {
            changeButtons.current.cash = b;
          }}
        />
        <Tile
          label={T.card}
          value={card}
          change={r.card && !p.call_for_price ? () => start("card") : undefined}
          changeLabel={T.changeLabel(T.card, name)}
          buttonRef={(b) => {
            changeButtons.current.card = b;
          }}
        />
        {r.costView ? (
          <Tile
            label={T.costMargin}
            value={costText}
            change={r.costEdit ? () => start("cost") : undefined}
            changeLabel={T.changeLabel(T.cost, name)}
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
          warnLow={warnLow}
          commit={commit}
          reload={reload}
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
        warnLow={warnLow}
        commit={commit}
        reload={reload}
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

function Tile({
  label,
  value,
  change,
  changeLabel,
  buttonRef,
}: {
  label: string;
  value: string;
  change: (() => void) | undefined;
  changeLabel: string;
  buttonRef: (button: HTMLButtonElement | null) => void;
}) {
  return (
    <div className={TILE}>
      <p className="text-caption text-fg-muted">{label}</p>
      <p className="text-price break-words text-fg-primary">{value}</p>
      {change ? (
        <button
          ref={buttonRef}
          type="button"
          className={LINK}
          onClick={change}
          aria-label={changeLabel}
        >
          {T.change}
        </button>
      ) : null}
    </div>
  );
}

/** `check: false` only right after this screen's own save (call for price off, then the price). */
type Commit = (write: () => Promise<PricingAnswer | null>, check?: boolean) => Promise<void>;
type WarnLow = ((value: number) => { pct: number; lowest: number } | null) | undefined;

/** The cash price: "Price BDT" through the server's shop-price route (R1-5). */
function CashForm({
  pricing: p,
  warnLow,
  commit,
  reload,
  onDone,
  onCancel,
  variantId,
}: {
  pricing: Pricing;
  warnLow: WarnLow;
  commit: Commit;
  reload: () => Promise<void>;
  onDone: () => void;
  onCancel: () => void;
  variantId: string;
}) {
  const [removeRegion, setRemoveRegion] = useState(true);
  return (
    <AmountForm
      label={T.newPrice}
      helper={T.priceHelp}
      initial={p.shop_amount === null ? "" : String(p.shop_amount)}
      parse={parsePrice}
      warnLow={warnLow}
      submit={(amount) =>
        commit(() =>
          adminFetch<PricingAnswer>(shopPricePath(variantId), {
            method: "POST",
            body: { amount, remove_region: p.region_amount !== null && removeRegion },
          }),
        )
      }
      reload={reload}
      onDone={onDone}
      onCancel={onCancel}
    >
      {p.region_amount !== null ? (
        <Checkbox
          label={T.removeRegion}
          checked={removeRegion}
          onChange={(e) => setRemoveRegion(e.target.checked)}
        />
      ) : null}
    </AmountForm>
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
  warnLow,
  commit,
  reload,
  onDone,
  onClose,
}: {
  ask: "on" | "off" | null;
  pricing: Pricing;
  variantId: string;
  warnLow: WarnLow;
  commit: Commit;
  reload: () => Promise<void>;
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
    onSuccess: () => onDone(null),
  });
  // Set once call for price is off: a retry then only sends the price.
  const offDone = useRef(false);
  const offField = useRef<HTMLInputElement>(null);
  const close = () => {
    on.reset();
    if (offDone.current) {
      // Call for price went off but the price was not saved: switch it on again, so a published
      // product is not left without a price (the server takes a price only after it is off).
      void commit(
        () =>
          adminFetch<PricingAnswer>(pricingPath(variantId), {
            method: "POST",
            body: { card_amount: null, call_for_price: true },
          }),
        false,
      ).catch(() => reload());
    }
    offDone.current = false;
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
            <Button variant="secondary" onClick={close}>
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
            {T.cfp.onBody(p.amount === null ? null : formatPrice(p.amount))}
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
            warnLow={warnLow}
            submitLabel={T.cfp.offConfirm}
            fieldRef={offField}
            submit={async (amount) => {
              if (!offDone.current) {
                await commit(() =>
                  adminFetch<PricingAnswer>(pricingPath(variantId), {
                    method: "POST",
                    body: { card_amount: null, call_for_price: false },
                  }),
                );
                offDone.current = true;
              }
              await commit(
                () =>
                  adminFetch<PricingAnswer>(shopPricePath(variantId), {
                    method: "POST",
                    body: { amount, remove_region: false },
                  }),
                false,
              );
            }}
            reload={reload}
            onDone={() => {
              offDone.current = false;
              onDone("cash");
            }}
            onCancel={close}
          />
        </div>
      </Modal>
    </>
  );
}

/**
 * One amount field with Save and Cancel; Enter saves. Plain checks first, then (for a price and
 * `cost.view` roles) the margin warning, then the save. A failed save keeps the input.
 */
function AmountForm({
  label,
  helper,
  initial,
  parse,
  warnLow,
  submit,
  submitLabel = T.save,
  fieldRef,
  reload,
  onDone,
  onCancel,
  children,
}: {
  label: string;
  helper: string;
  initial: string;
  parse: (text: string) => { value: number | null } | { error: string };
  warnLow?: WarnLow;
  submit: (value: number | null) => Promise<void>;
  submitLabel?: string;
  /** The field, for a dialog that focuses it first. */
  fieldRef?: RefObject<HTMLInputElement | null>;
  reload: () => Promise<void>;
  onDone: () => void;
  onCancel: () => void;
  children?: ReactNode;
}) {
  const [text, setText] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [low, setLow] = useState<{ pct: number; lowest: number } | null>(null);
  const ownField = useRef<HTMLInputElement>(null);
  const field = fieldRef ?? ownField;
  const mutation = useMutation({
    mutationFn: submit,
    onSuccess: onDone,
  });

  function go(confirmed: boolean) {
    if (mutation.isPending) return;
    const parsed = parse(text);
    if ("error" in parsed) {
      setError(parsed.error);
      field.current?.focus();
      return;
    }
    if (!confirmed && warnLow && parsed.value !== null) {
      const warn = warnLow(parsed.value);
      if (warn) {
        setLow(warn);
        return;
      }
    }
    setLow(null);
    mutation.mutate(parsed.value);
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
        onChange={(e) => {
          setText(e.target.value);
          setError(null);
          setLow(null);
          // A new value goes through the checks again, the margin warning too.
          mutation.reset();
        }}
        helper={helper}
        error={error ?? undefined}
      />
      {children}
      {low ? (
        <Alert
          variant="warning"
          live
          title={T.tooLow.title}
          action={
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => setLow(null)}>
                {T.tooLow.back}
              </Button>
              <Button onClick={() => go(true)}>{T.tooLow.confirm}</Button>
            </div>
          }
        >
          {T.tooLow.body(low.pct, formatPrice(low.lowest))}
        </Alert>
      ) : null}
      {mutation.error ? (
        <SaveError
          error={mutation.error}
          onRetry={() => go(true)}
          onReload={async () => {
            await reload();
            mutation.reset();
          }}
        />
      ) : null}
      {low ? null : (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" loading={mutation.isPending}>
            {mutation.isPending ? T.saving : submitLabel}
          </Button>
          <Button variant="ghost" onClick={onCancel}>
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
  onRetry,
  onReload,
}: {
  error: Error;
  onRetry: () => void;
  onReload: () => Promise<void>;
}) {
  const state = error instanceof ApiError ? error.state : "error";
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
        <Button variant="secondary" onClick={onRetry}>
          {T.retry}
        </Button>
      }
    >
      {T.saveError.body}
    </Alert>
  );
}
