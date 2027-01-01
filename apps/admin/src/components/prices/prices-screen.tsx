"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Button,
  Checkbox,
  Input,
  Modal,
  Pagination,
  Select,
  Skeleton,
  TAKA,
  Toggle,
  cx,
  formatNumber,
  formatPrice,
} from "@technova/ui";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { MARGIN_RULE, PRICE_STOCK, PRICE_TABLE, SCREEN_STATES } from "../../lib/messages.ts";
import {
  DEFAULTS,
  PAGE_SIZE,
  PARALLEL,
  MAX_PRICE,
  SAVE_MAX,
  buildRows,
  cardFixOf,
  changeOf,
  inPool,
  isFiltered,
  marginFloor,
  overviewPath,
  parseParams,
  saveRow,
  toSearch,
  type Change,
  type Draft,
  type Failure,
  type OverviewProduct,
  type Params,
  type Pricing,
  type ProductVariants,
  type Row,
  type RowError,
} from "../../lib/prices-table.ts";
import { pricingPath, type PricingAnswer } from "../../lib/price.ts";
import { categoryTree, type Category } from "../../lib/products-list.ts";
import { EmptyState, ErrorState } from "../screen-state.tsx";
import type { StockChange } from "../../lib/prices-stock.ts";
import { StockCells, StockHead, useStockColumns, type StockColumns } from "./stock-cells.tsx";

const BASE = "/catalogue/prices";
const CARD = "rounded-tile border border-line-default bg-surface-card shadow-card";
const TH = "whitespace-nowrap px-3 py-2.5 text-left text-body-sm font-medium text-fg-secondary";
const TD = "px-3 py-3 align-middle text-body text-fg-primary";

type Page = { rows: Row[]; count: number; all: number | undefined };
type Brand = { id: string; name: string };
type RowState = { kind: "saved" } | { kind: "failed"; reason: Failure };
type Pending = { row: Row; change: Change }[];
/** What a Save leaves out: rows that need a fix, and valid rows past the limit. */
type Left = { skipped: number; later: number };
const NO_STOCK: StockChange[] = [];

/** The page's rows: the overview (filters, paging), the products' variants, each one's pricing. */
async function loadPage(path: `/admin/${string}`): Promise<Page> {
  const overview = await adminFetch<{
    products: (OverviewProduct & ProductVariants)[];
    count: number;
    counts?: Partial<Record<string, number>>;
  }>(path);
  const all = overview.counts?.all;
  if (overview.products.length === 0) return { rows: [], count: overview.count, all };
  const products = overview.products;
  const ids = products.flatMap((p) => (p.variants ?? []).map((v) => v.id));
  const answers = await inPool(ids, PARALLEL, (id) => adminFetch<PricingAnswer>(pricingPath(id)));
  const pricing = new Map(answers.map((a, i) => [ids[i]!, a.pricing]));
  return { rows: buildRows(overview.products, products, pricing), count: overview.count, all };
}

const initialText = (row: Row) => (row.pricing.amount === null ? "" : String(row.pricing.amount));

const rowApi = {
  get: async (path: `/admin/${string}`) => (await adminFetch<PricingAnswer>(path)).pricing,
  post: async (path: `/admin/${string}`, body: Record<string, unknown>) =>
    (await adminFetch<PricingAnswer>(path, { method: "POST", body })).pricing,
};

/**
 * Catalogue → Prices (issue 2319, in the A04/A10 table style): one row per variant, its price
 * (what customers pay) and call for price. Changed rows are marked; Save sends each row on its
 * own, and a row that fails keeps what was typed. With `stock.view`, a column per location
 * (stock-cells.tsx): its numbers go in the same Save, each cell on its own.
 */
export function PricesScreen({
  canEdit,
  owner,
  stockView = false,
}: {
  canEdit: boolean;
  owner: boolean;
  stockView?: boolean;
}) {
  const router = useRouter();
  const search = useSearchParams();
  const qc = useQueryClient();
  const params = parseParams(new URLSearchParams(search.toString()));
  const path = overviewPath(params);
  const key = ["price-rows", path];

  const page = useQuery({
    queryKey: key,
    queryFn: () => loadPage(path),
    // A read is up to ~50 requests: only a page change, a filter or Retry asks again.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const brands = useQuery({
    queryKey: ["brands"],
    queryFn: () => adminFetch<{ brands: Brand[] }>("/admin/brands?limit=200"),
  });
  const categories = useQuery({
    queryKey: ["product-categories"],
    queryFn: () =>
      adminFetch<{ product_categories: Category[] }>(
        "/admin/product-categories?fields=id,name,parent_category_id&limit=1000",
      ),
  });

  // What was typed, and how each row's last save went; both belong to one page of rows.
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [states, setStates] = useState<Record<string, RowState>>({});
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState("");
  const [confirm, setConfirm] = useState<{
    batch: Pending;
    flagged: Pending;
    left: Left;
    stock: StockChange[];
  } | null>(null);
  // Rows the server refused for the minimum margin: the Owner saves them with a reason (#2435).
  const [below, setBelow] = useState<Pending>([]);
  const [reason, setReason] = useState("");
  const rows = page.data?.rows ?? [];
  const stockCols = useStockColumns(
    stockView,
    [...new Set(rows.map((r) => r.productId))],
    rows.map((r) => r.variantId),
  );
  const [seenPath, setSeenPath] = useState(path);
  if (seenPath !== path) {
    setSeenPath(path);
    stockCols.reset();
    setDrafts({});
    setStates({});
    setShowErrors(false);
    setResult("");
  }

  const changes = rows.flatMap((row) => {
    const change = changeOf(row, drafts[row.variantId]);
    return change === null ? [] : [{ row, change }];
  });
  const invalid = changes.filter(
    (c): c is { row: Row; change: RowError } => typeof c.change === "string",
  );
  const valid = changes.filter(
    (c): c is { row: Row; change: Change } => typeof c.change !== "string",
  );
  const stockCount = stockCols.valid.length + stockCols.invalid.length;
  const dirty = changes.length + stockCount > 0;

  // Leaving with unsaved changes asks first: closing or reloading the tab, and every link.
  const leaving = useRef(false);
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      if (leaving.current) return;
      e.preventDefault();
    };
    const onClick = (e: globalThis.MouseEvent) => {
      const a = (e.target as HTMLElement | null)?.closest?.("a[href]");
      if (!a || e.defaultPrevented || e.button !== 0) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.getAttribute("target")) return;
      if (window.confirm(PRICE_STOCK.leave)) {
        leaving.current = true;
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("beforeunload", onUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      document.removeEventListener("click", onClick, true);
      leaving.current = false;
    };
  }, [dirty]);

  // From the URL as it is now, so a search that lands after another filter keeps it.
  const go = (next: Partial<Params>, how: "push" | "replace" = "push") => {
    if (dirty && !window.confirm(PRICE_STOCK.leave)) return false;
    const now = parseParams(new URLSearchParams(window.location.search));
    const qs = toSearch({ ...now, page: 1, ...next });
    router[how](qs ? `${BASE}?${qs}` : BASE, { scroll: false });
    return true;
  };

  // Paging links are plain links (packages/ui); inside the app they move without a reload.
  const onLinkClick = (e: MouseEvent<HTMLElement>) => {
    const a = (e.target as HTMLElement).closest("a");
    const href = a?.getAttribute("href");
    if (!href?.startsWith(`${BASE}?`) && href !== BASE) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    router.push(href, { scroll: false });
  };

  function setDraft(row: Row, next: Draft) {
    setDrafts((all) => {
      const merged: Draft = { ...all[row.variantId], ...next };
      // A new price brings a new suggestion: a card price chosen for the old one goes.
      if (next.price !== undefined) {
        delete merged.card;
        delete merged.removeCard;
      }
      if (merged.price === initialText(row)) delete merged.price;
      if (merged.callForPrice === row.pricing.call_for_price) delete merged.callForPrice;
      const out = { ...all };
      if (merged.price === undefined && merged.callForPrice === undefined) {
        delete out[row.variantId];
      } else out[row.variantId] = merged;
      return out;
    });
    setStates((all) => without(all, row.variantId));
    setResult("");
  }

  function discard() {
    stockCols.reset();
    setDrafts({});
    setStates({});
    setShowErrors(false);
    setResult("");
  }

  function startSave() {
    if (saving) return;
    // A row that needs a fix stays as it is; it never holds back the others.
    const skipped = invalid.length + stockCols.invalid.length;
    if (skipped) setShowErrors(true);
    if (!valid.length && !stockCols.valid.length) {
      if (skipped) {
        // Cleared first, so the same sentence is announced again on every Save.
        const text = PRICE_TABLE.bar.result(0, 0, skipped, 0);
        setResult("");
        setTimeout(() => setResult(text), 100);
        document
          .getElementById(
            invalid.length
              ? `price-${invalid[0]!.row.variantId}`
              : `stock-${stockCols.invalid[0]!}`,
          )
          ?.focus();
      }
      return;
    }
    // At most SAVE_MAX in one Save: prices first, then stock cells.
    const batch = valid.slice(0, SAVE_MAX);
    const stock = stockCols.valid.slice(0, SAVE_MAX - batch.length);
    const left = {
      skipped,
      later: valid.length - batch.length + stockCols.valid.length - stock.length,
    };
    // With a minimum margin the server decides; without one a price below cost only asks.
    const flagged = batch.filter(
      (c) =>
        c.row.pricing.min_margin_pct === 0 && marginFloor(c.row.pricing, c.change.amount) !== null,
    );
    if (flagged.length) setConfirm({ batch, flagged, left, stock });
    else void run(batch, left, undefined, stock);
  }

  function setPricing(variantId: string, pricing: Pricing) {
    qc.setQueryData<Page>(key, (old) =>
      old
        ? {
            ...old,
            rows: old.rows.map((r) => (r.variantId === variantId ? { ...r, pricing } : r)),
          }
        : old,
    );
  }

  // Each row on its own: one that fails never undoes the others, and keeps what was typed.
  async function run(batch: Pending, left: Left, why?: string, stock = NO_STOCK) {
    setSaving(true);
    setResult("");
    const refused: Pending = [];
    const stockSaved = stockCols.save(stock);
    const outcome = await inPool(batch, PARALLEL, async ({ row, change }) => {
      const result = await saveRow(row, change, rowApi, why);
      // The row shows the prices as they are now; a failed one keeps what was typed.
      if (result.pricing) setPricing(row.variantId, result.pricing);
      if (result.ok) {
        setDrafts((all) => without(all, row.variantId));
        setStates((s) => ({ ...s, [row.variantId]: { kind: "saved" } }));
      } else {
        if (owner && result.reason === "below_margin") {
          refused.push({ row: { ...row, pricing: result.pricing ?? row.pricing }, change });
        }
        const failed: RowState = { kind: "failed", reason: result.reason };
        setStates((s) => ({ ...s, [row.variantId]: failed }));
      }
      return result.ok;
    });
    const saved = outcome.filter(Boolean).length + (await stockSaved);
    const sent = outcome.length + stock.length;
    setResult(PRICE_TABLE.bar.result(saved, sent - saved, left.skipped, left.later));
    setSaving(false);
    setBelow(refused);
    // Kept after a failed save, for the next try.
    if (why && saved === outcome.length) setReason("");
  }

  if (page.error instanceof ApiError && page.error.state === "forbidden") {
    return (
      <Main>
        <ErrorState state="forbidden" />
      </Main>
    );
  }

  const body = () => {
    if (page.isPending || (page.isError && page.isFetching)) return <SkeletonTable />;
    if (page.isError) {
      const state = page.error instanceof ApiError ? page.error.state : "error";
      return <ErrorState state={state} onRetry={() => void page.refetch()} />;
    }
    const data = page.data;
    if (!isFiltered(params) && (data.all ?? data.count) === 0) {
      return (
        <EmptyState title={PRICE_TABLE.empty.title} description={PRICE_TABLE.empty.description} />
      );
    }
    if (data.rows.length === 0) {
      return (
        <EmptyState
          title={PRICE_TABLE.noMatch.title}
          description={PRICE_TABLE.noMatch.description}
          action={
            <Button variant="secondary" onClick={() => go(DEFAULTS)}>
              {PRICE_TABLE.filters.clear}
            </Button>
          }
        />
      );
    }
    const totalPages = Math.ceil(data.count / PAGE_SIZE);
    const stockShown = stockCols.stock;
    const first = (params.page - 1) * PAGE_SIZE + 1;
    const last = Math.min(params.page * PAGE_SIZE, data.count);
    return (
      <div className="flex flex-col gap-4" aria-busy={page.isFetching} onClick={onLinkClick}>
        <PriceTable
          rows={data.rows}
          drafts={drafts}
          states={states}
          showErrors={showErrors}
          canEdit={canEdit}
          owner={owner}
          saving={saving}
          onDraft={setDraft}
          stock={stockShown ? stockCols : null}
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-body-sm text-fg-secondary">
            {PRICE_TABLE.paging.showing(
              formatNumber(first),
              formatNumber(last),
              formatNumber(data.count),
            )}
          </p>
          <Pagination
            page={params.page}
            totalPages={totalPages}
            basePath={BASE}
            query={toSearch({ ...params, page: 1 })}
            label={PRICE_TABLE.paging.label}
            previousLabel={PRICE_TABLE.paging.previous}
            nextLabel={PRICE_TABLE.paging.next}
            pageLabel={PRICE_TABLE.paging.page}
          />
        </div>
      </div>
    );
  };

  return (
    <Main>
      <header className="flex flex-col gap-1">
        <h1 className="text-h2 text-fg-primary">
          {stockView ? PRICE_STOCK.title : PRICE_TABLE.title}
        </h1>
        <p className="text-body-sm text-fg-secondary">
          {!canEdit ? PRICE_TABLE.readOnly : stockView ? PRICE_STOCK.intro : PRICE_TABLE.intro}
        </p>
      </header>
      <Filters
        params={params}
        brands={brands.data?.brands ?? []}
        categories={categories.data?.product_categories ?? []}
        go={go}
      />
      {stockView && stockCols.query.isError && page.isSuccess ? (
        <p
          role="alert"
          className="flex flex-wrap items-center gap-3 text-body-sm text-status-danger-text"
        >
          {stockCols.stock ? PRICE_STOCK.reloadFailed : PRICE_STOCK.loadFailed}
          <Button
            variant="secondary"
            loading={stockCols.query.isFetching}
            onClick={() => void stockCols.query.refetch()}
          >
            {PRICE_STOCK.retry}
          </Button>
        </p>
      ) : null}
      {body()}
      <p role="status" className="sr-only">
        {result}
      </p>
      {dirty || result ? (
        <SaveBar
          count={changes.length + stockCount}
          fix={showErrors ? invalid.length + stockCols.invalid.length : 0}
          overLimit={valid.length + stockCols.valid.length > SAVE_MAX}
          saving={saving}
          result={result}
          onSave={startSave}
          onDiscard={discard}
        />
      ) : null}
      <Modal
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={PRICE_TABLE.confirm.title}
        closeLabel={PRICE_TABLE.close}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirm(null)}>
              {PRICE_TABLE.confirm.back}
            </Button>
            <Button
              onClick={() => {
                const { batch, left, stock } = confirm!;
                setConfirm(null);
                void run(batch, left, undefined, stock);
              }}
            >
              {PRICE_TABLE.confirm.save}
            </Button>
          </div>
        }
      >
        <p className="text-body text-fg-primary">{PRICE_TABLE.confirm.body}</p>
        <ul className="mt-2 list-disc pl-5 text-body text-fg-primary">
          {confirm?.flagged.map(({ row, change }) => (
            <li key={row.variantId}>
              {PRICE_TABLE.confirm.line(
                nameOf(row),
                formatPrice(change.amount!),
                formatPrice(marginFloor(row.pricing, change.amount)!),
              )}
            </li>
          ))}
        </ul>
      </Modal>
      {below.length ? (
        <OwnerReason
          rows={below}
          reason={reason}
          onReason={setReason}
          onClose={() => {
            setBelow([]);
            setReason("");
          }}
          onSave={(why) => {
            setBelow([]);
            void run(below, { skipped: 0, later: 0 }, why);
          }}
        />
      ) : null}
    </Main>
  );
}

function without<T>(all: Record<string, T>, id: string): Record<string, T> {
  const out = { ...all };
  delete out[id];
  return out;
}

/** The Owner's one reason for the rows below the minimum margin; the others are saved already. */
function OwnerReason({
  rows,
  reason,
  onReason,
  onClose,
  onSave,
}: {
  rows: Pending;
  reason: string;
  onReason: (reason: string) => void;
  onClose: () => void;
  onSave: (reason: string) => void;
}) {
  const [tried, setTried] = useState(false);
  const ready = reason.trim().length >= 3;
  const save = () => (ready ? onSave(reason.trim()) : setTried(true));
  return (
    <Modal
      open
      onClose={onClose}
      title={PRICE_TABLE.owner.title}
      closeLabel={PRICE_TABLE.close}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {MARGIN_RULE.back}
          </Button>
          <Button onClick={save}>{MARGIN_RULE.confirm}</Button>
        </div>
      }
    >
      <p className="text-body text-fg-primary">{PRICE_TABLE.owner.body}</p>
      <ul className="my-2 list-disc pl-5 text-body text-fg-primary">
        {rows.map(({ row, change }) => {
          const lowest = marginFloor(row.pricing, change.amount);
          const [name, price] = [nameOf(row), formatPrice(change.amount!)];
          return (
            <li key={row.variantId}>
              {lowest === null
                ? `${name}: ${price}`
                : PRICE_TABLE.confirm.line(name, price, formatPrice(lowest))}
            </li>
          );
        })}
      </ul>
      <Input
        label={MARGIN_RULE.reason}
        value={reason}
        maxLength={500}
        onChange={(e) => onReason(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) save();
        }}
        error={tried && !ready ? MARGIN_RULE.reasonNeeded : undefined}
      />
    </Modal>
  );
}

const nameOf = (row: Row) => (row.variant ? `${row.title} · ${row.variant}` : row.title);

function Main({ children }: { children: React.ReactNode }) {
  return <main className="flex flex-col gap-4 pb-24">{children}</main>;
}

function SaveBar({
  count,
  fix,
  overLimit,
  saving,
  result,
  onSave,
  onDiscard,
}: {
  count: number;
  fix: number;
  overLimit: boolean;
  saving: boolean;
  result: string;
  onSave: () => void;
  onDiscard: () => void;
}) {
  const T = PRICE_TABLE.bar;
  return (
    <section
      aria-label={T.label}
      className={cx(
        CARD,
        "sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-3 px-4 py-3",
      )}
    >
      <p className="text-body text-fg-primary">
        {count ? <span className="font-semibold">{T.count(count)}</span> : null}
        {count && fix ? <span className="text-status-danger-text"> · {T.fix(fix)}</span> : null}
        {count && overLimit ? (
          <span className="text-fg-secondary"> · {T.limit(SAVE_MAX)}</span>
        ) : null}
        {/* After a save, what it did; failed rows stay counted as changes. */}
        {count && result ? <span className="text-fg-secondary"> · {result}</span> : null}
        {!count && result ? <span>{result}</span> : null}
      </p>
      {count ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={onDiscard} disabled={saving}>
            {T.discard}
          </Button>
          <Button onClick={onSave} loading={saving}>
            {saving ? PRICE_TABLE.saving : T.save}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function Head({ stock }: { stock?: StockColumns | null }) {
  const C = PRICE_TABLE.columns;
  return (
    <thead className="bg-surface-page">
      <tr>
        <th scope="col" className={cx(TH, "rounded-l-md")}>
          {C.product}
        </th>
        <th scope="col" className={TH}>
          {C.sku}
        </th>
        <th scope="col" className={TH}>
          {C.price}
        </th>
        <th scope="col" className={TH}>
          {C.callForPrice}
        </th>
        {stock?.stock ? <StockHead locations={stock.stock.locations} className={TH} /> : null}
        <th scope="col" className={cx(TH, "rounded-r-md")}>
          {C.result}
        </th>
      </tr>
    </thead>
  );
}

function PriceTable({
  rows,
  drafts,
  states,
  showErrors,
  canEdit,
  owner,
  saving,
  onDraft,
  stock,
}: {
  rows: Row[];
  drafts: Record<string, Draft>;
  states: Record<string, RowState>;
  showErrors: boolean;
  canEdit: boolean;
  owner: boolean;
  saving: boolean;
  onDraft: (row: Row, next: Draft) => void;
  stock: StockColumns | null;
}) {
  return (
    <div className={cx(CARD, "relative overflow-x-auto p-4")}>
      <table className="w-full min-w-3xl border-separate border-spacing-0">
        <Head stock={stock} />
        <tbody>
          {rows.map((row) => (
            <PriceRow
              key={row.variantId}
              row={row}
              draft={drafts[row.variantId]}
              state={states[row.variantId]}
              showErrors={showErrors}
              canEdit={canEdit}
              owner={owner}
              saving={saving}
              onDraft={onDraft}
              stock={stock}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PriceRow({
  row,
  draft,
  state,
  showErrors,
  canEdit,
  owner,
  saving,
  onDraft,
  stock,
}: {
  row: Row;
  draft: Draft | undefined;
  state: RowState | undefined;
  showErrors: boolean;
  canEdit: boolean;
  owner: boolean;
  saving: boolean;
  onDraft: (row: Row, next: Draft) => void;
  stock: StockColumns | null;
}) {
  const id = row.variantId;
  const name = nameOf(row);
  const change = changeOf(row, draft);
  const error = typeof change === "string" ? change : null;
  const ok = change !== null && typeof change !== "string" ? change : null;
  const cfp = draft?.callForPrice ?? row.pricing.call_for_price;
  const priceChanged = draft?.price !== undefined;
  const cfpChanged = draft?.callForPrice !== undefined;
  const floor = marginFloor(row.pricing, ok?.amount);
  // The new price no longer fits the card price: a new one (or none) is saved with it.
  const fix = canEdit ? cardFixOf(row, draft) : null;
  const hasRegion = typeof row.pricing.region_amount === "number";
  const noteId = `note-${id}`;

  const notes: {
    text: string;
    tone: "danger" | "warning" | "success" | "muted";
    /** A link to the product page, where the card price is changed. */
    product?: boolean;
  }[] = [];
  if (state?.kind === "failed") {
    notes.push({
      text:
        owner && state.reason === "below_margin"
          ? PRICE_TABLE.owner.again
          : PRICE_TABLE.failed[state.reason],
      tone: "danger",
      product: state.reason === "card",
    });
  }
  if (fix) {
    notes.push({
      text: PRICE_TABLE.cardFix.note(
        formatPrice(fix.card),
        formatPrice(fix.min),
        formatPrice(fix.max),
      ),
      tone: "warning",
    });
  }
  // The card field is always checked: a wrong one shows at once, like the price's own errors.
  if (error && (showErrors || error !== "required")) {
    notes.push({
      text:
        error === "too_high"
          ? PRICE_TABLE.rowErrors.too_high(formatPrice(MAX_PRICE))
          : error === "card" && fix
            ? PRICE_TABLE.rowErrors.card(formatPrice(fix.min), formatPrice(fix.max))
            : error === "card"
              ? PRICE_TABLE.failed.card
              : PRICE_TABLE.rowErrors[error],
      tone: "danger",
    });
  }
  if (floor !== null) notes.push({ text: PRICE_TABLE.margin(formatPrice(floor)), tone: "warning" });
  if (cfpChanged && cfp) notes.push({ text: PRICE_TABLE.cfpOnWarning, tone: "warning" });
  if (ok?.amount !== undefined && hasRegion)
    notes.push({ text: PRICE_TABLE.regionNote, tone: "muted" });
  if (state?.kind === "saved" && !draft) notes.push({ text: PRICE_TABLE.saved, tone: "success" });
  if (change !== null && !notes.length) notes.push({ text: PRICE_TABLE.changed, tone: "muted" });

  const marked = "bg-brand-primary-soft";
  return (
    <tr className="[&>td]:border-b [&>td]:border-line-default">
      <td className={TD}>
        <div className="flex min-w-56 items-center gap-3">
          <Photo src={row.thumbnail} />
          <div className="flex flex-col">
            <Link
              href={`/catalogue/products/${row.productId}`}
              className="font-semibold text-fg-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              {row.title}
            </Link>
            {row.variant ? (
              <span className="text-body-sm text-fg-secondary">{row.variant}</span>
            ) : null}
          </div>
        </div>
      </td>
      <td className={cx(TD, "whitespace-nowrap text-fg-secondary")}>
        {row.sku ?? PRICE_TABLE.noSku}
      </td>
      <td className={cx(TD, "w-48", priceChanged && marked)}>
        {canEdit ? (
          <Input
            id={`price-${id}`}
            label={PRICE_TABLE.priceLabel(name)}
            hideLabel
            prefix={TAKA}
            inputMode="numeric"
            autoComplete="off"
            className="min-w-36"
            value={cfp ? "" : (draft?.price ?? initialText(row))}
            placeholder={cfp ? PRICE_TABLE.callForPriceOn : PRICE_TABLE.noPrice}
            disabled={cfp || saving}
            aria-invalid={
              error && error !== "card" && (showErrors || error !== "required") ? true : undefined
            }
            aria-describedby={noteId}
            onChange={(e) => onDraft(row, { price: e.target.value })}
          />
        ) : (
          <span className={cx("tabular-nums", row.pricing.amount === null && "text-fg-secondary")}>
            {row.pricing.call_for_price
              ? PRICE_TABLE.callForPriceOn
              : row.pricing.amount === null
                ? PRICE_TABLE.noPrice
                : formatPrice(row.pricing.amount)}
          </span>
        )}
        {fix ? (
          <div className="mt-2 flex flex-col gap-2">
            <Input
              id={`card-${id}`}
              label={PRICE_TABLE.cardFix.label}
              aria-label={PRICE_TABLE.cardFix.labelFor(name)}
              compact
              prefix={TAKA}
              inputMode="numeric"
              autoComplete="off"
              className="min-w-36"
              value={draft?.removeCard ? "" : (draft?.card ?? String(fix.suggested))}
              placeholder={draft?.removeCard ? PRICE_TABLE.cardFix.removed : undefined}
              disabled={draft?.removeCard || saving}
              aria-invalid={error === "card" ? true : undefined}
              aria-describedby={noteId}
              onChange={(e) => onDraft(row, { card: e.target.value })}
            />
            <Checkbox
              label={PRICE_TABLE.cardFix.remove}
              aria-label={PRICE_TABLE.cardFix.removeFor(name)}
              checked={draft?.removeCard ?? false}
              disabled={saving}
              onChange={(e) => onDraft(row, { removeCard: e.target.checked })}
            />
          </div>
        ) : null}
      </td>
      <td className={cx(TD, cfpChanged && marked)}>
        <Toggle
          label={<span className="sr-only">{PRICE_TABLE.callForPriceLabel(name)}</span>}
          checked={cfp}
          disabled={!canEdit || saving}
          aria-describedby={noteId}
          onChange={(e) => onDraft(row, { callForPrice: e.target.checked })}
        />
      </td>
      {stock?.stock ? (
        <StockCells
          columns={stock}
          stock={stock.stock}
          variantId={id}
          name={name}
          showErrors={showErrors}
          saving={saving}
          className={TD}
        />
      ) : null}
      <td className={cx(TD, "min-w-56")}>
        <div id={noteId} className="flex flex-col gap-1">
          {notes.map((n) => (
            <span
              key={n.text}
              className={cx(
                "text-body-sm",
                n.tone === "danger" && "font-semibold text-status-danger-text",
                n.tone === "warning" && "text-status-warning-text",
                n.tone === "success" && "text-status-success-text",
                n.tone === "muted" && "text-fg-secondary",
              )}
            >
              {n.text}
              {n.product ? (
                <>
                  {" "}
                  <Link
                    href={`/catalogue/products/${row.productId}`}
                    className="text-brand-primary-text underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                  >
                    {PRICE_TABLE.openProduct}
                  </Link>
                </>
              ) : null}
            </span>
          ))}
        </div>
      </td>
    </tr>
  );
}

function Photo({ src }: { src: string | null }) {
  const box = "size-10 shrink-0 rounded-md border border-line-default bg-surface-page";
  if (!src || !/^(https:\/\/|\/)/.test(src)) {
    return <span role="img" aria-label={PRICE_TABLE.noPhoto} className={box} />;
  }
  // The shop's media host is not known at build time, so no next/image here.
  return <img src={src} alt="" loading="lazy" className={cx(box, "object-contain")} />;
}

function SkeletonTable() {
  return (
    <div role="status" className={cx(CARD, "relative overflow-x-auto p-4")}>
      <span className="sr-only">{SCREEN_STATES.loading}</span>
      <table aria-hidden className="w-full min-w-3xl border-separate border-spacing-0">
        <Head />
        <tbody>
          {Array.from({ length: 6 }, (_, i) => (
            <tr key={i}>
              {Array.from({ length: 5 }, (_, j) => (
                <td key={j} className={TD}>
                  <Skeleton className={j === 0 ? "h-10 w-48" : "h-4 w-20"} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Filters({
  params,
  brands,
  categories,
  go,
}: {
  params: Params;
  brands: Brand[];
  categories: Category[];
  go: (next: Partial<Params>, how?: "push" | "replace") => boolean;
}) {
  const T = PRICE_TABLE.filters;

  // Search: the URL follows 300 ms after the last key; back/forward bring their own text.
  const [text, setText] = useState(params.q);
  const [urlQ, setUrlQ] = useState(params.q);
  if (params.q !== urlQ) {
    setUrlQ(params.q);
    if (params.q !== text.trim()) setText(params.q);
  }
  useEffect(() => {
    const wanted = text.trim();
    if (wanted === params.q) return;
    const timer = setTimeout(() => {
      // Kept back: the typed search goes back to the one in use.
      if (!go({ q: wanted }, "replace")) setText(params.q);
    }, 300);
    return () => clearTimeout(timer);
    // `go` reads the URL itself; only the text and the URL's search matter here.
  }, [text, params.q]);

  const sortedBrands = [...brands].sort((a, b) =>
    a.name.localeCompare(b.name, "en", { sensitivity: "base" }),
  );

  return (
    <section aria-label={T.label} className={cx(CARD, "flex flex-wrap items-end gap-4 p-4")}>
      <Input
        className="w-full md:w-64"
        type="search"
        label={T.search}
        placeholder={T.searchHelp}
        value={text}
        maxLength={100}
        onChange={(e) => setText(e.target.value)}
      />
      <Select
        className="w-full md:w-52"
        label={T.brand}
        placeholder={T.brandAll}
        value={params.brand}
        options={sortedBrands.map((b) => ({ value: b.id, label: b.name }))}
        onChange={(e) => go({ brand: e.target.value })}
      />
      <div className="flex flex-col gap-2">
        <Select
          className="w-full md:w-60"
          label={T.category}
          placeholder={T.categoryAll}
          value={params.category}
          options={categoryTree(categories).map((c) => ({
            value: c.id,
            // A native list cannot indent: spaces show the depth (as the products list).
            label: `${"\u00a0\u00a0\u00a0".repeat(c.depth)}${c.name}`,
          }))}
          onChange={(e) => go({ category: e.target.value, subcats: true })}
        />
        {params.category ? (
          <Checkbox
            label={T.subcats}
            checked={params.subcats}
            onChange={(e) => go({ subcats: e.target.checked })}
          />
        ) : null}
      </div>
      <Checkbox
        className="md:min-h-11"
        label={T.noPrice}
        checked={params.needs.includes("no_price")}
        onChange={(e) => go({ needs: e.target.checked ? ["no_price"] : [] })}
      />
      {isFiltered(params) ? (
        <Button variant="ghost" onClick={() => go(DEFAULTS)}>
          {T.clear}
        </Button>
      ) : null}
    </section>
  );
}
