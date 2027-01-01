"use client";

import { useQuery } from "@tanstack/react-query";
import { Input, cx } from "@technova/ui";
import { useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { PRICE_STOCK as T } from "../../lib/messages.ts";
import { PARALLEL, inPool } from "../../lib/prices-table.ts";
import {
  cellKey,
  cellOf,
  readPageStock,
  stockChanges,
  stockFailure,
  stockRequest,
  type PageStock,
  type StockChange,
  type StockDraft,
  type StockFailure,
} from "../../lib/prices-stock.ts";
import type { StockAnswer, StockLocation } from "../../lib/stock.ts";

type CellState = { kind: "saved" } | { kind: "failed"; reason: StockFailure; now?: number };

/**
 * The stock columns of Catalogue → Prices (issue 2319): the page's stock, what was typed in it and
 * how each cell's last save went. Only with `stock.view`; where a number can be changed comes from
 * the API (`editable`). Each cell saves on its own, with the Stock card's route and rules.
 */
export function useStockColumns(
  enabled: boolean,
  productIds: readonly string[],
  variantIds: readonly string[],
) {
  const query = useQuery({
    queryKey: ["price-stock", productIds],
    queryFn: () => readPageStock(productIds, (path) => adminFetch<StockAnswer>(path)),
    enabled: enabled && productIds.length > 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const [drafts, setDrafts] = useState<Record<string, StockDraft>>({});
  const [states, setStates] = useState<Record<string, CellState>>({});
  const stock = enabled ? query.data : undefined;
  // Read again (issue 2473): a number kept because the read after its save failed, or any other
  // at the number seen, is no change; the box shows the number read.
  const [readAt, setReadAt] = useState(query.dataUpdatedAt);
  if (query.dataUpdatedAt !== readAt) {
    setReadAt(query.dataUpdatedAt);
    setDrafts((all) => {
      const out = Object.fromEntries(
        Object.entries(all).filter(([, d]) => d.text.trim() !== String(d.seen)),
      );
      return Object.keys(out).length === Object.keys(all).length ? all : out;
    });
  }
  const { valid, invalid } = stockChanges(variantIds, stock, drafts);

  function setText(variantId: string, place: StockLocation, text: string) {
    const key = cellKey(variantId, place.id);
    const stocked = cellOf(stock?.rows.get(variantId), place).stocked ?? 0;
    setDrafts((all) => {
      const seen = all[key]?.seen ?? stocked;
      const out = { ...all };
      // Back at the number on hand: nothing left to save.
      if (text === String(stocked)) delete out[key];
      else out[key] = { text, seen };
      return out;
    });
    setStates((all) => {
      const out = { ...all };
      delete out[key];
      return out;
    });
  }

  function reset() {
    setDrafts({});
    setStates({});
  }

  /** Saves these cells, then reads the stock again; the count of those saved. */
  async function save(batch: readonly StockChange[]): Promise<number> {
    if (!batch.length) return 0;
    const errors = new Map<string, unknown>();
    await inPool(batch, PARALLEL, async (c) => {
      const req = stockRequest(c);
      try {
        await adminFetch(req.path, { method: "POST", body: req.body });
      } catch (error) {
        errors.set(c.key, error);
      }
    });
    // The numbers as they are now: the saved ones, and what a 409 was about.
    const read = await query.refetch();
    const now = read.data;
    const next: Record<string, CellState> = {};
    const settled = new Set<string>();
    const moved: Record<string, number> = {};
    for (const c of batch) {
      const error = errors.get(c.key);
      if (!errors.has(c.key)) {
        next[c.key] = { kind: "saved" };
        settled.add(c.key);
        continue;
      }
      const at = read.isSuccess
        ? now?.rows.get(c.variantId)?.levels[c.locationId]?.stocked
        : undefined;
      const reason = stockFailure(error, c.seen, at);
      next[c.key] =
        reason === "changed" ? { kind: "failed", reason, now: at! } : { kind: "failed", reason };
      // The typed number stays; a changed one is now checked against the new number.
      if (reason === "changed") moved[c.key] = at!;
    }
    setDrafts((all) => {
      const out = { ...all };
      for (const key of settled) {
        const saved = batch.find((c) => c.key === key)!.quantity;
        // Not read again: the saved number stays in the box, as the number seen.
        if (read.isSuccess) delete out[key];
        else out[key] = { text: String(saved), seen: saved };
      }
      for (const [key, seen] of Object.entries(moved)) {
        if (out[key]) out[key] = { ...out[key], seen };
      }
      return out;
    });
    setStates((all) => ({ ...all, ...next }));
    return settled.size;
  }

  return {
    enabled,
    query,
    stock,
    drafts,
    states,
    valid,
    invalid,
    setText,
    reset,
    save,
  };
}

export type StockColumns = ReturnType<typeof useStockColumns>;

/** One header cell per location. */
export function StockHead({
  locations,
  className,
}: {
  locations: StockLocation[];
  className: string;
}) {
  return (
    <>
      {locations.map((place) => (
        <th key={place.id} scope="col" className={className}>
          {T.column(place.name)}
          {place.sells ? null : (
            <span className="block text-caption font-normal text-fg-muted">{T.notSold}</span>
          )}
        </th>
      ))}
    </>
  );
}

/** A row's stock cells: a number to change where the API allows it, else what there is. */
export function StockCells({
  columns,
  stock,
  variantId,
  name,
  showErrors,
  saving,
  className,
}: {
  columns: StockColumns;
  stock: PageStock;
  variantId: string;
  name: string;
  showErrors: boolean;
  saving: boolean;
  className: string;
}) {
  const row = stock.rows.get(variantId);
  return (
    <>
      {stock.locations.map((place) => {
        const key = cellKey(variantId, place.id);
        const cell = cellOf(row, place);
        const draft = columns.drafts[key];
        const state = columns.states[key];
        const noteId = `stock-note-${key}`;
        const bad = cell.kind === "edit" && columns.invalid.includes(key);
        const changed = columns.valid.some((c) => c.key === key);
        const note =
          state?.kind === "failed"
            ? state.reason === "changed"
              ? T.failed.changed(state.now!)
              : T.failed[state.reason]
            : bad && (showErrors || draft?.text !== "")
              ? T.invalid
              : state?.kind === "saved" && !changed
                ? T.saved
                : changed
                  ? T.changed
                  : null;
        const tone =
          state?.kind === "failed" || bad
            ? "font-semibold text-status-danger-text"
            : state?.kind === "saved"
              ? "text-status-success-text"
              : "text-fg-secondary";
        return (
          <td key={place.id} className={cx(className, (changed || bad) && "bg-brand-primary-soft")}>
            {cell.kind === "edit" ? (
              <Input
                id={`stock-${key}`}
                label={T.label(name, place.name)}
                hideLabel
                compact
                inputMode="numeric"
                autoComplete="off"
                className="w-24"
                value={draft?.text ?? String(cell.stocked)}
                disabled={saving}
                aria-invalid={bad && showErrors ? true : undefined}
                aria-describedby={noteId}
                onChange={(e) => columns.setText(variantId, place, e.target.value)}
              />
            ) : cell.kind === "untracked" ? (
              <span className="text-body-sm text-fg-secondary" title={T.untrackedHelp}>
                {T.untracked}
                <span className="sr-only">: {T.untrackedHelp}</span>
              </span>
            ) : cell.kind === "none" ? (
              <span className="text-fg-secondary" title={T.noneHelp}>
                {T.none}
                <span className="sr-only">{T.noneHelp}</span>
              </span>
            ) : (
              <span className="tabular-nums">
                {cell.stocked ?? T.none}
                {cell.kind === "kit" ? (
                  <span className="ml-2 text-body-sm text-fg-secondary" title={T.kitHelp}>
                    {T.kit}
                    <span className="sr-only">: {T.kitHelp}</span>
                  </span>
                ) : null}
              </span>
            )}
            {cell.reserved > 0 ? (
              <span className="block text-caption text-fg-muted">{T.reserved(cell.reserved)}</span>
            ) : null}
            <span id={noteId} className={cx("block text-body-sm", tone)}>
              {note}
            </span>
          </td>
        );
      })}
    </>
  );
}
