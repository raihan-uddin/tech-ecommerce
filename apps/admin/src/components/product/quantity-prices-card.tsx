"use client";

import { Alert, Button, Skeleton, TAKA, formatNumber, formatPrice } from "@technova/ui";
import { IconPlus, IconX } from "@technova/ui/icons";
import { lowestAllowedPrice } from "@technova/clients/pricing-guard";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { activityKey } from "../../lib/activity.ts";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { QUANTITY_PRICES as T, SCREEN_STATES } from "../../lib/messages.ts";
import { marginAsked, marginRefusal, pricingPath, type PricingAnswer } from "../../lib/price.ts";
import {
  checkRows,
  discountOf,
  guardOf,
  marginFloor,
  MAX_TIERS,
  otherListNotes,
  ownListNote,
  parseQuantity,
  quantityPricesChanged,
  quantityPricesPath,
  rowsOf,
  suggestAmounts,
  suggestQuantities,
  type Guard,
  type QuantityPrices,
  type QuantityPricesAnswer,
  type Row,
  type RowProblem,
  type Tier,
} from "../../lib/quantity-prices.ts";
import { parseTaka } from "../../lib/price.ts";
import { isDirty } from "../../lib/ui.ts";
import { Card, TextField } from "../ui/index.ts";
import { useProduct } from "./context.ts";
import { MarginRefusal } from "./margin-refusal.tsx";
import { useLeaveWarning } from "./use-leave-warning.ts";

type Variant = { id: string; title?: string | null; sku: string | null };

/**
 * Quantity prices (issue 2366): "from 10 pieces, ৳2,750 each", one card per variant. Shown for
 * `prices.view` when the shop sells with them (the API's `enabled`); `prices.edit` changes them.
 * The API checks, saves and audits; below the minimum margin it takes only the Owner's save, with
 * a reason (issue 2435).
 */
export function QuantityPricesCard() {
  const { product, rights } = useProduct();
  const variants = product.variants ?? [];
  if (!rights.price.view || variants.length === 0) return null;
  return (
    <>
      {variants.map((v) => (
        <VariantQuantityPrices
          key={v.id}
          variant={v}
          title={variants.length > 1 ? T.titleOf(v.sku ?? v.title ?? v.id) : T.title}
        />
      ))}
    </>
  );
}

function VariantQuantityPrices({ variant, title }: { variant: Variant; title: string }) {
  const { product, rights } = useProduct();
  const qc = useQueryClient();
  const key = ["variant-quantity-prices", variant.id];
  const query = useQuery({
    queryKey: key,
    queryFn: () => adminFetch<QuantityPricesAnswer>(quantityPricesPath(variant.id)),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  // Cost and the minimum margin: the price tiles' own query (same key), `cost.view` only.
  const guardQuery = useQuery({
    queryKey: ["variant-pricing", variant.id],
    queryFn: () => adminFetch<PricingAnswer>(pricingPath(variant.id)),
    enabled: rights.price.costView,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  // The skeleton waits a moment, so a shop without quantity prices shows no card flashing by.
  // Only before the first answer: a later read that fails (after a price save) leaves the rows
  // and what was typed in them.
  const loading = !query.data && (query.isPending || (query.isError && query.isFetching));
  const slow = useSlow(loading);

  if (loading) {
    if (!slow) return null;
    return (
      <Card title={title}>
        <p className="sr-only" role="status">
          {T.loading}
        </p>
        <Skeleton className="h-10 rounded-lg" />
        <Skeleton className="h-10 rounded-lg" />
      </Card>
    );
  }
  if (!query.data) {
    const forbidden = query.error instanceof ApiError && query.error.state === "forbidden";
    return (
      <Card title={title}>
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
      </Card>
    );
  }
  const data = query.data.quantity_prices;
  // The shop does not sell with quantity prices (`features.quantityPrices` off).
  if (!data.enabled) return null;
  const guard = guardOf(guardQuery.data?.pricing);
  if (!rights.price.card || data.restricted) return <ReadOnly title={title} data={data} />;
  return (
    <Editor
      title={title}
      variantId={variant.id}
      data={data}
      guard={guard}
      onSaved={(answer) => {
        qc.setQueryData(key, answer);
        void qc.invalidateQueries({ queryKey: activityKey(product.id) });
      }}
      reload={async () => {
        // A failed read answers with the old data: only a fresh answer fills the rows.
        const r = await query.refetch();
        return r.isSuccess ? r.data.quantity_prices : undefined;
      }}
      stale={query.isError && !query.isFetching}
      retry={() => void query.refetch()}
    />
  );
}

/** The rows as text: `prices.view` without `prices.edit`, or one is for a group or region only. */
function ReadOnly({ title, data }: { title: string; data: QuantityPrices }) {
  return (
    <Card title={title}>
      <ListNotes data={data} />
      <Prices base={data.amount} tiers={data.tiers} />
      <p className="text-body-sm text-fg-secondary">
        {data.restricted ? T.restricted : T.readOnly}
      </p>
    </Card>
  );
}

/** Its own price list is off or limited; other bulk lists sell the variant too (issue 2442). */
function ListNotes({ data }: { data: QuantityPrices }) {
  const own = ownListNote(data);
  const others = otherListNotes(data);
  return (
    <>
      {own && !own.paid ? (
        <Alert variant="warning" title={T.lists.offTitle}>
          {own.text}
        </Alert>
      ) : null}
      {own?.paid ? <p className="text-body-sm text-fg-primary">{own.text}</p> : null}
      {others.map((text) => (
        <p key={text} className="text-body-sm break-words text-fg-primary">
          {text}
        </p>
      ))}
    </>
  );
}

function Prices({ base, tiers }: { base: number | null; tiers: readonly Tier[] }) {
  if (!tiers.length) return <p className="text-body text-fg-secondary">{T.none}</p>;
  return (
    <ul className="flex flex-col divide-y divide-line-default">
      {base !== null ? (
        <li className="flex justify-between gap-3 py-2 text-body text-fg-secondary">
          <span>{T.onePrice}</span>
          <span className="tabular-nums">{formatPrice(base)}</span>
        </li>
      ) : null}
      {tiers.map((t) => {
        const off = discountOf(base, t.amount);
        return (
          <li
            key={`${t.min_quantity}:${t.amount}`}
            className="flex flex-wrap justify-between gap-3 py-2 text-body"
          >
            <span className="text-fg-primary">
              {T.from} {formatNumber(t.min_quantity)} {T.pieces}
            </span>
            <span className="tabular-nums text-fg-primary">
              {formatPrice(t.amount)} {T.each}
              {off ? (
                <span className="ml-2 text-body-sm text-status-success-text">
                  {T.less(formatPrice(off.taka), off.pct)}
                </span>
              ) : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

const PROBLEM: Record<string, string> = {
  "quantity.invalid": T.problem.quantityInvalid,
  "quantity.notRising": T.problem.quantityNotRising,
  "amount.invalid": T.problem.amountInvalid,
  "amount.notFalling": T.problem.amountNotFalling,
};

function Editor({
  title,
  variantId,
  data,
  guard,
  onSaved,
  reload,
  stale,
  retry,
}: {
  title: string;
  variantId: string;
  /** The latest read: a price saved in Basics moves the price of one piece here too. */
  data: QuantityPrices;
  guard: Guard | null;
  onSaved: (answer: QuantityPricesAnswer) => void;
  reload: () => Promise<QuantityPrices | undefined>;
  /** The latest read failed: what the card shows may be old. */
  stale: boolean;
  retry: () => void;
}) {
  const { rights } = useProduct();
  const base = data.amount;
  // The tiers the rows were filled from: the save's "changed meanwhile" check compares with them.
  const [from, setFrom] = useState<Tier[]>(data.tiers);
  const [rows, setRows] = useState<Row[]>(() => rowsOf(data.tiers));
  const [saved, setSaved] = useState(false);
  // Problems show once a field has text, and for every row after a save was tried.
  const [tried, setTried] = useState(false);
  const [reason, setReason] = useState("");
  const [low, setLow] = useState<{ pieces: number; lowest: number }[] | null>(null);
  const dirty = isDirty(rowsOf(from), rows);
  useLeaveWarning(dirty);
  // A later read with other tiers fills the rows only while nothing is typed: typing is kept.
  const latest = useRef({ rows, dirty, from: JSON.stringify(from) });
  latest.current = { rows, dirty, from: JSON.stringify(from) };
  const tiersNow = JSON.stringify(data.tiers);
  useEffect(() => {
    if (tiersNow === latest.current.from || latest.current.dirty) return;
    const next = JSON.parse(tiersNow) as Tier[];
    setFrom(next);
    setRows(rowsOf(next));
  }, [tiersNow]);
  // A new row's first field gets focus; after a removal, the row above it (or Add).
  const list = useRef<HTMLOListElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const focusRow = useRef<number | "add" | null>(null);
  useEffect(() => {
    const at = focusRow.current;
    if (at === null) return;
    if (at === "add") addButton.current?.focus();
    else list.current?.children[at]?.querySelector("input")?.focus();
    focusRow.current = null;
  }, [rows.length]);

  const { problems, tiers } = checkRows(rows, base);
  // Set at once: two presses in one moment both come before the screen knows a save runs.
  const sending = useRef(false);
  const mutation = useMutation({
    // Offline it fails at once, instead of waiting and then saving by itself.
    networkMode: "always",
    onSettled: () => {
      sending.current = false;
    },
    mutationFn: async ({ send, reason }: { send: Tier[]; typed: Row[]; reason?: string }) => {
      // The route has no stale-write check: refuse (as 409) when someone changed them meanwhile.
      const now = await adminFetch<QuantityPricesAnswer>(quantityPricesPath(variantId));
      if (quantityPricesChanged(from, now.quantity_prices.tiers)) throw new ApiError(409);
      return adminFetch<QuantityPricesAnswer>(quantityPricesPath(variantId), {
        method: "POST",
        body: { tiers: send, ...(reason ? { below_margin_reason: reason } : {}) },
      });
    },
    onSuccess: (answer, { typed }) => {
      const kept = answer.quantity_prices.tiers;
      setFrom(kept);
      setReason("");
      // Typed on during the save: that stays, and the card stays unsaved.
      if (!isDirty(typed, latest.current.rows)) {
        setRows(rowsOf(kept));
        setSaved(true);
      }
      onSaved(answer);
    },
  });

  async function loadAgain() {
    const fresh = await reload();
    if (!fresh) return;
    setFrom(fresh.tiers);
    setRows(rowsOf(fresh.tiers));
    setTried(false);
    setLow(null);
    mutation.reset();
  }

  function remove(i: number) {
    focusRow.current = i > 0 ? i - 1 : rows.length > 1 ? 0 : "add";
    change(rows.filter((_, k) => k !== i));
  }

  function change(next: Row[]) {
    setRows(next);
    setSaved(false);
    setLow(null);
    if (mutation.isError) mutation.reset();
  }
  const set = (i: number, patch: Partial<Row>) =>
    change(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));

  function add() {
    const [next] = suggestQuantities(quantityBefore(rows, rows.length));
    focusRow.current = rows.length;
    change([...rows, { quantity: next ? String(next) : "", amount: "" }]);
  }

  function go(confirmed: boolean) {
    if (sending.current) return;
    setTried(true);
    if (!tiers) return;
    // With a minimum margin the server decides, and the Owner goes on with a reason (issue 2435).
    if (!confirmed && guard?.pct === 0) {
      const under = tiers
        .map((t) => ({ pieces: t.min_quantity, lowest: marginFloor(guard, t.amount) }))
        .filter((x): x is { pieces: number; lowest: number } => x.lowest !== null);
      if (under.length) {
        setLow(under);
        return;
      }
    }
    setLow(null);
    sending.current = true;
    mutation.mutate({ send: tiers, typed: rows });
  }

  const state =
    mutation.error instanceof ApiError ? mutation.error.state : mutation.error ? "error" : null;
  const asked = marginAsked(mutation);
  const refused = mutation.error instanceof ApiError && mutation.error.status === 400;

  return (
    <Card
      title={title}
      save={{ dirty, pending: mutation.isPending, onSave: () => go(false), saved, label: T.save }}
    >
      <p className="text-body-sm text-fg-secondary">{T.help}</p>
      <ListNotes data={data} />
      {stale ? (
        <Alert
          variant="warning"
          live
          title={T.staleTitle}
          action={
            <Button variant="secondary" onClick={retry}>
              {T.retry}
            </Button>
          }
        >
          {T.staleBody}
        </Alert>
      ) : null}
      {base === null ? (
        <p className="text-body text-fg-secondary">{T.noBase}</p>
      ) : (
        <div className="flex items-center justify-between gap-3 rounded-lg bg-surface-page px-3.5 py-2.5 text-body">
          <span className="text-fg-secondary">{T.onePrice}</span>
          <span className="tabular-nums text-fg-primary">{formatPrice(base)}</span>
        </div>
      )}
      {rows.length === 0 ? <p className="text-body text-fg-secondary">{T.none}</p> : null}
      {rows.length ? (
        // Column names for sighted staff; each field has its own full label.
        <div
          aria-hidden
          className="-mb-1.5 grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_--spacing(11)] gap-2 px-3 text-caption font-semibold text-fg-secondary"
        >
          <span>{T.columnPieces}</span>
          <span>{T.columnPrice}</span>
        </div>
      ) : null}
      <ol ref={list} className="flex flex-col gap-3">
        {rows.map((row, i) => (
          <EditRow
            key={i}
            n={i + 1}
            row={row}
            problem={problems[i]!}
            showAll={tried}
            base={base}
            previous={previousOf(rows, i, base)}
            quantityBefore={quantityBefore(rows, i)}
            guard={guard}
            onChange={(patch) => set(i, patch)}
            onRemove={() => remove(i)}
          />
        ))}
      </ol>
      {base !== null && rows.length < MAX_TIERS ? (
        <button
          ref={addButton}
          type="button"
          onClick={add}
          className="inline-flex w-fit items-center gap-1.5 rounded-full px-3 py-1.5 text-body-sm font-semibold text-brand-primary-text transition-colors hover:bg-brand-primary-soft focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          <IconPlus size={16} />
          {T.add}
        </button>
      ) : rows.length >= MAX_TIERS ? (
        <p className="text-caption text-fg-muted">{T.max(MAX_TIERS)}</p>
      ) : null}
      {tried && !tiers && dirty ? (
        <p role="alert" className="text-body-sm text-status-danger-text">
          {T.fixFirst}
        </p>
      ) : null}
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
          <ul className="flex flex-col gap-1">
            {low.map((x) => (
              <li key={x.pieces}>{T.tooLow.row(formatNumber(x.pieces), formatPrice(x.lowest))}</li>
            ))}
          </ul>
        </Alert>
      ) : null}
      {marginRefusal(mutation.error) ? null : state === "conflict" || refused ? (
        <Alert
          variant="warning"
          live
          title={refused ? T.refusedTitle : SCREEN_STATES.conflict.title}
          action={
            <Button variant="secondary" onClick={() => void loadAgain()}>
              {SCREEN_STATES.conflict.action}
            </Button>
          }
        >
          {refused ? T.refused : SCREEN_STATES.conflict.body}
        </Alert>
      ) : state && state !== "session" ? (
        <Alert
          variant="error"
          live
          title={SCREEN_STATES[state].title}
          action={
            // With the reason on the screen, its own button saves again.
            state === "forbidden" || asked ? null : (
              <Button variant="secondary" onClick={() => go(true)}>
                {T.retry}
              </Button>
            )
          }
        >
          {SCREEN_STATES[state].body}
        </Alert>
      ) : null}
      {asked ? (
        <MarginRefusal
          code={asked}
          owner={rights.owner === true}
          lowest={guard ? formatPrice(lowestAllowedPrice(guard.cost, guard.pct)) : null}
          reason={reason}
          onReason={setReason}
          saving={mutation.isPending}
          onBack={() => mutation.reset()}
          onSave={(why) => {
            // The rows as they are now: they can be typed in while a save runs.
            setTried(true);
            if (!tiers || sending.current) return;
            sending.current = true;
            mutation.mutate({ send: tiers, typed: rows, reason: why });
          }}
        />
      ) : null}
    </Card>
  );
}

/** True once `pending` has lasted 400 ms, so a quick answer shows no skeleton first. */
function useSlow(pending: boolean): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!pending) {
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => setSlow(true), 400);
    return () => clearTimeout(timer);
  }, [pending]);
  return slow;
}

/** The most pieces of a valid row above row `i`, or null. */
function quantityBefore(rows: readonly Row[], i: number): number | null {
  const all = rows.slice(0, i).map((r) => parseQuantity(r.quantity) ?? 0);
  const most = Math.max(0, ...all);
  return most > 0 ? most : null;
}

/** The price a row must stay under: the lowest valid price above it, else the price of one piece. */
function previousOf(rows: readonly Row[], i: number, base: number | null): number | null {
  let out = base;
  for (const r of rows.slice(0, i)) {
    const a = parseTaka(r.amount);
    if (typeof a === "number" && a >= 1) out = out === null ? a : Math.min(out, a);
  }
  return out;
}

function EditRow({
  n,
  row,
  problem,
  showAll,
  base,
  previous,
  quantityBefore,
  guard,
  onChange,
  onRemove,
}: {
  n: number;
  row: Row;
  problem: RowProblem;
  showAll: boolean;
  base: number | null;
  previous: number | null;
  quantityBefore: number | null;
  guard: Guard | null;
  onChange: (patch: Partial<Row>) => void;
  onRemove: () => void;
}) {
  const quantityError =
    problem.quantity && (showAll || row.quantity.trim())
      ? PROBLEM[`quantity.${problem.quantity}`]
      : null;
  const amountError =
    problem.amount && (showAll || row.amount.trim()) ? PROBLEM[`amount.${problem.amount}`] : null;
  const pieces = parseQuantity(row.quantity);
  const typed = parseTaka(row.amount);
  const amount = typeof typed === "number" && typed >= 1 ? typed : null;
  const off = amount !== null && !problem.amount ? discountOf(base, amount) : null;
  const floor = marginFloor(guard, amount);
  const guardLowest = guard ? marginFloor(guard, 1) : null;
  return (
    <li className="flex flex-col gap-1.5 rounded-lg border border-line-default p-3">
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_--spacing(11)] items-start gap-2">
        <TextField
          label={T.quantityLabel(n)}
          hideLabel
          value={row.quantity}
          onValueChange={(quantity) => onChange({ quantity })}
          inputMode="numeric"
          autoComplete="off"
          placeholder={T.pieces}
          error={quantityError}
          onSuggest={(v) => (v.trim() ? [] : suggestQuantities(quantityBefore).map(String))}
          suggestLabel={T.suggestQuantity}
        />
        <TextField
          label={T.amountLabel(n)}
          hideLabel
          value={row.amount}
          onValueChange={(value) => onChange({ amount: value })}
          inputMode="numeric"
          autoComplete="off"
          placeholder={`${TAKA} ${T.each}`}
          error={amountError}
          onSuggest={(v) =>
            v.trim() ? [] : suggestAmounts(previous, guardLowest).map((a) => formatNumber(a))
          }
          suggestLabel={T.suggestAmount}
        />
        <button
          type="button"
          aria-label={T.remove(n)}
          onClick={onRemove}
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-fg-muted transition-colors hover:bg-status-danger-soft hover:text-status-danger-text focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          <IconX size={16} />
        </button>
      </div>
      {floor !== null ? (
        <p className="text-caption text-status-warning-text">{T.rowLow(formatPrice(floor))}</p>
      ) : off ? (
        <p className="text-caption text-status-success-text">
          {T.less(formatPrice(off.taka), off.pct)}
          {pieces !== null && amount !== null
            ? ` · ${T.example(pieces, formatPrice(pieces * amount))}`
            : null}
        </p>
      ) : null}
    </li>
  );
}
