"use client";

import { useQuery } from "@tanstack/react-query";
import { Modal, cx } from "@technova/ui";
import { IconBolt, IconPackage, IconRefresh, IconSearch, IconX } from "@technova/ui/icons";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import { adminFetch } from "../lib/admin-fetch.ts";
import { SHELL } from "../lib/messages.ts";
import type { PaletteEntry } from "../lib/nav.ts";
import type { Overview } from "../lib/products-list.ts";
import {
  fuzzyMatch,
  isPaletteShortcut,
  moveActive,
  OPEN_PALETTE_EVENT,
  rankBy,
  type Match,
} from "../lib/ui.ts";
import { confirmLeave } from "./product/use-leave-warning.ts";
import { ICONS } from "./rail.tsx";
import { Highlighted } from "./ui/highlighted.tsx";
import { useRecent } from "./ui/use-recent.ts";

const T = SHELL.palette;
const PRODUCT_LIMIT = 8;
const MIN_QUERY = 2;

type Product = { id: string; title: string; sku: string };
type Row =
  | { kind: "entry"; entry: PaletteEntry; match: Match; group: string }
  | { kind: "product"; product: Product; match: Match; group: string };

/** A recent pick: a page's id, or a product with what its row shows. */
type Recent = { page: string } | { product: Product };

function parseRecentRow(raw: string): Recent | null {
  try {
    const v = JSON.parse(raw) as Partial<{ page: unknown; product: Partial<Product> }>;
    if (typeof v.page === "string") return { page: v.page };
    const p = v.product;
    if (p && typeof p.id === "string" && typeof p.title === "string" && typeof p.sku === "string") {
      return { product: { id: p.id, title: p.title, sku: p.sku } };
    }
  } catch {
    // An old or foreign value: skipped.
  }
  return null;
}

const noSubscribe = () => () => {};

/** "⌘K" on Apple devices, "Ctrl K" elsewhere; nothing in the server's HTML. */
function useShortcutLabel(): string | null {
  return useSyncExternalStore(
    noSubscribe,
    () => (/Mac|iPhone|iPad/.test(navigator.userAgent) ? T.shortcutMac : T.shortcutOther),
    () => null,
  );
}

function useDebounced(value: string, ms: number): string {
  const [out, setOut] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setOut(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return out;
}

/**
 * The top bar's "Search products or pages" (149:2486; the owner's wording, issue 2400) and ⌘K /
 * Ctrl+K: jump to a page or action the role may use, or to a product found by name or SKU through
 * the products overview. Recent picks first while nothing is typed. No AI: nothing is asked of a
 * model.
 */
export function CommandPalette({
  entries,
  canSearchProducts,
}: {
  entries: readonly PaletteEntry[];
  canSearchProducts: boolean;
}) {
  const [open, setOpen] = useState(false);
  const shortcut = useShortcutLabel();

  useEffect(() => {
    function onKey(e: globalThis.KeyboardEvent) {
      if (isPaletteShortcut(e)) {
        e.preventDefault();
        setOpen((v) => !v);
      }
    }
    // Home's "Find a product" opens it too (OPEN_PALETTE_EVENT).
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_PALETTE_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_PALETTE_EVENT, onOpen);
    };
  }, []);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-keyshortcuts="Meta+K Control+K"
        className="flex min-h-11 min-w-0 items-center gap-2.5 rounded-full bg-surface-card px-3 text-fg-muted shadow-float transition-shadow hover:shadow-dropdown hover:ring-1 hover:ring-line-default focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring max-md:size-11 max-md:justify-center md:flex-1 md:px-4.5 md:py-3"
      >
        <IconSearch size={18} className="text-fg-secondary" />
        <span className="min-w-0 flex-1 truncate text-left text-body-sm max-md:sr-only">
          {T.trigger}
        </span>
        {shortcut ? (
          <kbd
            aria-hidden
            className="hidden rounded-md bg-surface-page px-2 py-0.75 font-sans text-micro font-bold text-fg-secondary md:inline"
          >
            {shortcut}
          </kbd>
        ) : null}
      </button>
      {open ? (
        <Palette
          entries={entries}
          canSearchProducts={canSearchProducts}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function Palette({
  entries,
  canSearchProducts,
  onClose,
}: {
  entries: readonly PaletteEntry[];
  canSearchProducts: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [recentRaw, remember] = useRecent("palette", 6);
  const q = query.trim();
  const debounced = useDebounced(q, 200);
  const searching = canSearchProducts && debounced.length >= MIN_QUERY;

  const products = useQuery({
    queryKey: ["palette-products", debounced],
    queryFn: () =>
      adminFetch<Overview>(
        `/admin/products-overview?tab=all&q=${encodeURIComponent(debounced)}&limit=${PRODUCT_LIMIT}`,
      ),
    enabled: searching,
    staleTime: 30_000,
  });

  const rows = useMemo((): Row[] => {
    const none: Match = { score: 0, ranges: [] };
    if (!q) {
      const byId = new Map(entries.map((e) => [e.id, e]));
      const recent: Row[] = [];
      for (const raw of recentRaw) {
        const r = parseRecentRow(raw);
        if (!r) continue;
        if ("page" in r) {
          const entry = byId.get(r.page);
          if (entry) recent.push({ kind: "entry", entry, match: none, group: T.recent });
        } else if (canSearchProducts) {
          recent.push({ kind: "product", product: r.product, match: none, group: T.recent });
        }
      }
      const shown = new Set(recent.flatMap((r) => (r.kind === "entry" ? [r.entry.id] : [])));
      const rest = entries.filter((e) => !shown.has(e.id));
      return [
        ...recent,
        ...rest
          .filter((e) => e.kind === "action")
          .map((entry): Row => ({ kind: "entry", entry, match: none, group: T.actionsGroup })),
        ...rest
          .filter((e) => e.kind === "page")
          .map((entry): Row => ({ kind: "entry", entry, match: none, group: T.pages })),
      ];
    }
    const ranked = rankBy(entries, q, (e) => e.label).map(({ item, match }): Row => ({
      kind: "entry",
      entry: item,
      match,
      group: item.kind === "action" ? T.actionsGroup : T.pages,
    }));
    // Keep the groups together, each in its best-first order.
    const grouped = [
      ...ranked.filter((r) => r.group === T.pages),
      ...ranked.filter((r) => r.group === T.actionsGroup),
    ];
    const found =
      searching && debounced === q && products.data
        ? products.data.products.map((p): Row => ({
            kind: "product",
            product: { id: p.id, title: p.title, sku: p.skus[0] ?? "" },
            match: fuzzyMatch(p.title, q) ?? none,
            group: T.products,
          }))
        : [];
    return [...grouped, ...found];
  }, [q, entries, recentRaw, canSearchProducts, searching, debounced, products.data]);

  useEffect(
    () => setActive((i) => Math.min(Math.max(i, 0), Math.max(rows.length - 1, 0))),
    [rows.length],
  );
  useEffect(() => {
    document.getElementById(`${id}-opt-${active}`)?.scrollIntoView?.({ block: "nearest" });
  }, [active, id]);

  function go(row: Row) {
    const leaves = row.kind === "product" || !row.entry.external;
    // A page with unsaved changes asks first (the product screen's cards); stay = nothing happens.
    if (leaves && !confirmLeave()) return;
    onClose();
    if (row.kind === "product") {
      remember(JSON.stringify({ product: row.product }));
      router.push(`/catalogue/products/${row.product.id}`);
      return;
    }
    remember(JSON.stringify({ page: row.entry.id }));
    if (row.entry.external) window.open(row.entry.href, "_blank", "noreferrer");
    else router.push(row.entry.href);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    // Enter that confirms an IME composition (e.g. Bangla input) must not jump (keyCode 229:
    // Safari).
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (
      ["ArrowDown", "ArrowUp"].includes(e.key) ||
      (["Home", "End"].includes(e.key) && e.ctrlKey)
    ) {
      e.preventDefault();
      setActive((i) => moveActive(i, e.key, rows.length));
    } else if (e.key === "Enter" && rows[active]) {
      e.preventDefault();
      go(rows[active]);
    }
  }

  const waiting = searching && (debounced !== q || products.isFetching);
  const status =
    q && canSearchProducts && q.length < MIN_QUERY
      ? T.tooShort
      : waiting
        ? T.searching
        : products.isError && searching
          ? T.productsFailed
          : q && rows.length === 0
            ? T.noMatch
            : "";
  let lastGroup = "";

  return (
    <Modal
      open
      onClose={onClose}
      title={T.title}
      closeLabel={T.close}
      initialFocus={input}
      fullscreen
      size="lg"
      header={(titleId) => (
        <div className="flex min-h-0 flex-col gap-2 max-md:flex-1">
          <div className="flex items-center gap-2.5 border-b border-line-default pb-3 max-md:px-4 max-md:pt-4">
            <h2 id={titleId} className="sr-only">
              {T.title}
            </h2>
            <IconSearch size={20} className="text-fg-secondary" />
            <input
              ref={input}
              role="combobox"
              aria-expanded="true"
              aria-controls={`${id}-list`}
              aria-autocomplete="list"
              aria-activedescendant={rows[active] ? `${id}-opt-${active}` : undefined}
              aria-label={T.input}
              autoComplete="off"
              spellCheck={false}
              placeholder={T.placeholder}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={onKeyDown}
              className="min-w-0 flex-1 bg-transparent py-1.5 text-body-lg text-fg-primary outline-none placeholder:text-fg-muted"
            />
            <button
              type="button"
              onClick={onClose}
              aria-label={T.close}
              className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-fg-secondary hover:bg-surface-page hover:text-fg-primary focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              <IconX size={18} />
            </button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto max-md:px-2 md:max-h-100">
            <ul id={`${id}-list`} role="listbox" aria-label={T.title}>
              {rows.map((row, i) => {
                const heading = row.group !== lastGroup ? row.group : null;
                lastGroup = row.group;
                const key = row.kind === "entry" ? `e:${row.entry.id}` : `p:${row.product.id}`;
                return (
                  <li key={`${row.group}:${key}`} role="presentation">
                    {heading ? (
                      <p
                        aria-hidden
                        className="px-3 pt-3 pb-1 text-micro tracking-wide text-fg-muted uppercase"
                      >
                        {heading}
                      </p>
                    ) : null}
                    <div
                      id={`${id}-opt-${i}`}
                      role="option"
                      aria-selected={i === active}
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseMove={() => setActive(i)}
                      onClick={() => go(row)}
                      className={cx(
                        "flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-body text-fg-primary",
                        i === active && "bg-surface-tile ring-1 ring-line-default",
                      )}
                    >
                      <RowIcon row={row} />
                      {row.kind === "entry" ? (
                        <>
                          <span className="min-w-0 flex-1 truncate">
                            <Highlighted text={row.entry.label} ranges={row.match.ranges} />
                            {row.entry.external ? (
                              <span className="sr-only">{SHELL.newTab}</span>
                            ) : null}
                          </span>
                          {row.entry.section ? (
                            <span className="shrink-0 text-caption text-fg-muted">
                              {row.entry.section}
                            </span>
                          ) : null}
                        </>
                      ) : (
                        <>
                          <span className="min-w-0 flex-1 truncate">
                            <Highlighted text={row.product.title} ranges={row.match.ranges} />
                          </span>
                          {row.product.sku ? (
                            <span className="shrink-0 text-caption text-fg-muted">
                              {T.sku(row.product.sku)}
                            </span>
                          ) : null}
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            <p
              role="status"
              className={cx("px-3 py-2 text-body-sm text-fg-muted", !status && "sr-only")}
            >
              {status}
            </p>
          </div>
          <p
            aria-hidden
            className="hidden border-t border-line-default pt-3 text-caption text-fg-muted md:block"
          >
            {T.hint}
          </p>
        </div>
      )}
    >
      {null}
    </Modal>
  );
}

function RowIcon({ row }: { row: Row }) {
  const Icon =
    row.group === T.recent
      ? IconRefresh
      : row.kind === "product"
        ? IconPackage
        : row.entry.kind === "action"
          ? IconBolt
          : (ICONS[row.entry.icon] ?? IconSearch);
  return (
    <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-surface-page text-fg-secondary">
      <Icon size={16} />
    </span>
  );
}
