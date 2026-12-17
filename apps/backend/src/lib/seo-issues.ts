import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import type { AuditActor } from "./audit/record";
import { recordAudit } from "./audit/record";
import { replaceSettingValue } from "./shop-setting-value";
import { dhakaDay } from "./indexnow";
import { indexabilityRow } from "./seo-indexability";
import { getStockState, type StockState } from "./stock-state";
import { BRAND_MODULE } from "../modules/brand";
import { SHOP_SETTINGS_MODULE } from "../modules/shop-settings";
import type ShopSettingsModuleService from "../modules/shop-settings/service";

/**
 * SEO issues report (issue 529). A nightly job and "Run now" store one snapshot in the shop
 * setting `seo_issues`. No migration.
 *
 * The out-of-stock clock is a map `{ product id: first Dhaka day seen out (YYYY-MM-DD) }` kept in
 * its own shop setting (`seo_issues_stock_clock`). The report never writes products: a product
 * write fires `product.updated` (search re-index, storefront revalidation, IndexNow), and a key in
 * product metadata could be dropped by a staff save or the catalogue import (lead review on #529).
 * The date is set the first night a tracked product is out, kept while it stays out (and while it
 * is untracked or its stock was not read), and dropped when it is back or gone. Nothing is
 * backfilled, so the 60-day count stays 0 until stock tracking is on and a product has then been
 * out for 60 days.
 *
 * A product is tracked when it has at least one variant and every variant keeps
 * `manage_inventory` on. One untracked variant makes the whole product untracked, matching
 * `getStockState` (a null quantity becomes "in stock").
 *
 * "Noindex by mistake" is only a product whose indexability reasons are exactly `staff`:
 * Hide from Google, on a published product that has a photo and no copy hold.
 */

export const ISSUES_KEY = "seo_issues";
/** The out-of-stock clock: product id → first Dhaka day seen out. */
export const CLOCK_KEY = "seo_issues_stock_clock";
/** How long a run may spend reading the catalogue. Past this, the run stops without writing the clock. */
export const BUDGET_MS = 20_000;
export const PAGE_SIZE = 100;
export const OOS_DAYS = 60;
/** A featured intro of this many words is long enough. Fewer is an issue. */
export const INTRO_MIN_WORDS = 60;

export const ISSUE_TYPES = [
  "mistaken_noindex",
  "duplicate_title",
  "featured_intro",
  "discontinued",
  "missing_meta",
  "out_of_stock",
  "missing_alt",
] as const;
export type IssueType = (typeof ISSUE_TYPES)[number];

export const IMPACTS = ["high", "medium", "low"] as const;
export type Impact = (typeof IMPACTS)[number];

const IMPACT_OF: Record<IssueType, Impact> = {
  mistaken_noindex: "high",
  duplicate_title: "high",
  featured_intro: "high",
  discontinued: "high",
  missing_meta: "medium",
  out_of_stock: "medium",
  missing_alt: "low",
};

const IMPACT_RANK: Record<Impact, number> = { high: 0, medium: 1, low: 2 };

export type IssueEntity = "product" | "category" | "brand";

export type SeoIssueRow = {
  type: IssueType;
  impact: Impact;
  entity: IssueEntity;
  id: string;
  label: string;
  edit_path: string;
  alt_path?: string;
  alt_label?: string;
  /** Short fact the screen turns into a sentence: a count, a date, or a title. */
  detail?: string;
};

export type SeoIssuesSnapshot = {
  /** When the stored rows were produced. Null until a run finishes. */
  generated_at: string | null;
  complete: boolean;
  last_outcome: "success" | "incomplete" | "never";
  last_run_at: string | null;
  counts: Record<IssueType, number>;
  total: number;
  rows: SeoIssueRow[];
};

export type CatalogueProduct = {
  id: string;
  title: string;
  description?: string | null;
  status: string;
  thumbnail?: string | null;
  metadata?: Record<string, unknown> | null;
  images?: { metadata?: unknown }[] | null;
  categories?: { id: string; name?: string | null }[] | null;
  variants?: { id?: string; manage_inventory?: boolean | null }[] | null;
};

export type CatalogueCategory = {
  id: string;
  name: string;
  is_active?: boolean | null;
  is_internal?: boolean | null;
  metadata?: Record<string, unknown> | null;
};

export type CatalogueBrand = {
  id: string;
  name: string;
  is_active?: boolean | null;
  content?: Record<string, unknown> | null;
};

/** Product id → first Dhaka day (YYYY-MM-DD) the product was seen out of stock. */
export type StockClock = Record<string, string>;

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real calendar day, or null. Invalid dates are not kept on the clock. */
export function asDay(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = DAY.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return value;
}

/** Whole calendar days from `earlier` to `later` (negative when `earlier` is after). */
export function daysBefore(earlier: string, later: string): number {
  const utc = (day: string) => {
    const [year, month, date] = day.split("-").map(Number);
    return Date.UTC(year!, month! - 1, date!);
  };
  return Math.round((utc(later) - utc(earlier)) / 86_400_000);
}

/** Words split on whitespace. Empty text is 0. 60 words is not "under 60". */
export function wordCount(text: string | null | undefined): number {
  const trimmed = (text ?? "").trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function countsOf(rows: readonly SeoIssueRow[]): Record<IssueType, number> {
  const counts = Object.fromEntries(ISSUE_TYPES.map((type) => [type, 0])) as Record<
    IssueType,
    number
  >;
  for (const row of rows) counts[row.type] += 1;
  return counts;
}

export function emptySnapshot(): SeoIssuesSnapshot {
  return {
    generated_at: null,
    complete: false,
    last_outcome: "never",
    last_run_at: null,
    counts: countsOf([]),
    total: 0,
    rows: [],
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function ownEnglishDescription(fields: Record<string, unknown> | null | undefined): boolean {
  const text = fields?.seo_description;
  return typeof text === "string" && text.trim() !== "";
}

/** The English title the product page shows: own `seo_title`, otherwise the product title. */
export function renderedTitle(product: CatalogueProduct): string {
  const seo = product.metadata?.seo_title;
  if (typeof seo === "string" && seo.trim()) return seo.trim();
  return product.title.trim();
}

function isTracked(product: CatalogueProduct): boolean {
  const variants = product.variants ?? [];
  return variants.length > 0 && variants.every((variant) => variant.manage_inventory !== false);
}

function altPresent(metadata: unknown): boolean {
  const meta = asRecord(metadata);
  if (!meta) return false;
  if (typeof meta.alt === "string") return meta.alt.trim() !== "";
  const localized = asRecord(meta.alt);
  if (!localized) return false;
  return ["en", "bn"].some(
    (key) => typeof localized[key] === "string" && localized[key].trim() !== "",
  );
}

/** Photos on this product whose saved alt is empty. Products with no photos are 0. */
function missingAltCount(product: CatalogueProduct): number {
  const images = product.images ?? [];
  if (!images.length) return 0;
  return images.filter((image) => !altPresent(image.metadata)).length;
}

function productRow(
  product: CatalogueProduct,
  type: IssueType,
  extra: Pick<SeoIssueRow, "detail" | "alt_path" | "alt_label"> = {},
): SeoIssueRow {
  return {
    type,
    impact: IMPACT_OF[type],
    entity: "product",
    id: product.id,
    label: product.title.trim() || product.id,
    edit_path: `/products/${product.id}`,
    ...extra,
  };
}

/**
 * Every issue in one catalogue, plus which out-of-stock dates to set or clear.
 * `stock` is the state of tracked products only. A tracked product missing from it is left
 * alone (no flag, no date change). `today` is the Dhaka day the clock would write.
 */
export function assessSeoIssues(input: {
  products: readonly CatalogueProduct[];
  categories: readonly CatalogueCategory[];
  brands: readonly CatalogueBrand[];
  stock: Readonly<Record<string, StockState>>;
  today: string;
  /** The clock from the last run (stored setting); invalid days are ignored. */
  clock?: Readonly<Record<string, unknown>>;
}): { rows: SeoIssueRow[]; clock: StockClock } {
  if (!asDay(input.today)) throw new Error("today must be a calendar day (YYYY-MM-DD).");
  const rows: SeoIssueRow[] = [];
  const previous = input.clock ?? {};
  // Only products still in the catalogue carry over: a deleted product drops off the clock.
  const clock: StockClock = {};
  const titles = new Map<string, CatalogueProduct[]>();

  for (const product of input.products) {
    const meta = product.metadata ?? {};
    const published = product.status === "published";

    if (published && !ownEnglishDescription(meta)) {
      rows.push(productRow(product, "missing_meta", { detail: "template" }));
    }

    if (published) {
      const title = renderedTitle(product);
      if (title) {
        const key = title.toLocaleLowerCase("en");
        const group = titles.get(key) ?? [];
        group.push(product);
        titles.set(key, group);
      }
    }

    const missingAlts = missingAltCount(product);
    if (missingAlts > 0) {
      rows.push(productRow(product, "missing_alt", { detail: String(missingAlts) }));
    }

    if (published && meta.featured === true && wordCount(product.description) < INTRO_MIN_WORDS) {
      rows.push(
        productRow(product, "featured_intro", { detail: String(wordCount(product.description)) }),
      );
    }

    if (published && meta.manufacturer_discontinued === true) {
      const successor = meta.successor_id;
      const hasSuccessor = typeof successor === "string" && successor.trim().length > 0;
      if (!hasSuccessor) rows.push(productRow(product, "discontinued"));
    }

    const reasons = indexabilityRow({
      id: product.id,
      title: product.title,
      handle: product.id,
      status: product.status,
      thumbnail: product.thumbnail,
      metadata: product.metadata,
    }).reasons;
    if (reasons.length === 1 && reasons[0] === "staff") {
      rows.push(productRow(product, "mistaken_noindex"));
    }

    const stored = asDay(previous[product.id]);
    const state = isTracked(product) ? input.stock[product.id] : undefined;
    if (state === undefined) {
      // Untracked, or stock not read this run: keep what the clock had.
      if (stored) clock[product.id] = stored;
      continue;
    }
    if (state === "out") {
      const effective = stored ?? input.today;
      clock[product.id] = effective;
      if (daysBefore(effective, input.today) >= OOS_DAYS) {
        const category = (product.categories ?? []).find((item) => item.id);
        rows.push(
          productRow(product, "out_of_stock", {
            detail: effective,
            ...(category
              ? {
                  alt_path: `/categories/${category.id}`,
                  ...(category.name?.trim() ? { alt_label: category.name.trim() } : {}),
                }
              : {}),
          }),
        );
      }
    }
    // In stock or low: back, so the clock entry is dropped.
  }

  for (const group of titles.values()) {
    if (group.length < 2) continue;
    for (const product of group) {
      rows.push(productRow(product, "duplicate_title", { detail: renderedTitle(product) }));
    }
  }

  for (const category of input.categories) {
    if (category.is_active !== true || category.is_internal === true) continue;
    if (ownEnglishDescription(category.metadata)) continue;
    rows.push({
      type: "missing_meta",
      impact: "medium",
      entity: "category",
      id: category.id,
      label: category.name.trim() || category.id,
      edit_path: `/categories/${category.id}`,
      detail: "template",
    });
  }

  for (const brand of input.brands) {
    if (brand.is_active !== true) continue;
    if (ownEnglishDescription(brand.content)) continue;
    rows.push({
      type: "missing_meta",
      impact: "medium",
      entity: "brand",
      id: brand.id,
      label: brand.name.trim() || brand.id,
      edit_path: `/brands?text=${encodeURIComponent(brand.id)}`,
      detail: "template",
    });
  }

  rows.sort(
    (a, b) =>
      IMPACT_RANK[a.impact] - IMPACT_RANK[b.impact] ||
      a.type.localeCompare(b.type) ||
      a.label.localeCompare(b.label, "en", { sensitivity: "base" }) ||
      a.id.localeCompare(b.id),
  );
  return { rows, clock };
}

/** One page of the stored report. `counts` and `total` stay unfiltered so the tabs keep their numbers. */
export function pageIssues(
  snapshot: SeoIssuesSnapshot,
  opts: { type?: IssueType; limit: number; offset: number },
) {
  const filtered = opts.type
    ? snapshot.rows.filter((row) => row.type === opts.type)
    : snapshot.rows;
  return {
    generated_at: snapshot.generated_at,
    complete: snapshot.complete,
    last_outcome: snapshot.last_outcome,
    last_run_at: snapshot.last_run_at,
    counts: snapshot.counts,
    total: snapshot.total,
    count: filtered.length,
    limit: opts.limit,
    offset: opts.offset,
    rows: filtered.slice(opts.offset, opts.offset + opts.limit),
  };
}

function rowMarker(row: unknown): unknown {
  if (row && typeof row === "object" && "id" in row) return (row as { id: unknown }).id;
  return row;
}

/**
 * Reads a catalogue in pages. Stops incomplete when the time budget runs out, or when a full
 * page repeats (the query ignored `skip`). An incomplete read must not be assessed: a partial
 * catalogue would clear out-of-stock dates for products the run never saw.
 */
export async function readAllPages<T>(
  load: (skip: number) => Promise<T[]>,
  opts: { pageSize: number; budgetMs: number; started: number; now: () => number },
): Promise<{ rows: T[]; complete: boolean }> {
  const rows: T[] = [];
  let previous: unknown;
  for (let skip = 0; ; skip += opts.pageSize) {
    if (opts.now() - opts.started > opts.budgetMs) return { rows, complete: false };
    const page = await load(skip);
    const marker = rowMarker(page[0]);
    if (page.length === opts.pageSize && previous !== undefined && marker === previous) {
      return { rows, complete: false };
    }
    rows.push(...page);
    if (page.length !== opts.pageSize) return { rows, complete: true };
    previous = marker;
  }
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function isIssueType(value: unknown): value is IssueType {
  return typeof value === "string" && (ISSUE_TYPES as readonly string[]).includes(value);
}

function normalizeRow(value: unknown): SeoIssueRow | null {
  const row = asRecord(value);
  if (!row || !isIssueType(row.type) || typeof row.id !== "string") return null;
  if (row.entity !== "product" && row.entity !== "category" && row.entity !== "brand") return null;
  if (typeof row.label !== "string" || typeof row.edit_path !== "string") return null;
  const impact = IMPACT_OF[row.type];
  const out: SeoIssueRow = {
    type: row.type,
    impact,
    entity: row.entity,
    id: row.id,
    label: row.label,
    edit_path: row.edit_path,
  };
  if (typeof row.alt_path === "string" && row.alt_path) out.alt_path = row.alt_path;
  if (typeof row.alt_label === "string" && row.alt_label) out.alt_label = row.alt_label;
  if (typeof row.detail === "string" && row.detail) out.detail = row.detail;
  return out;
}

/** The stored report, or an empty one when nothing has run (or the value is unreadable). */
export function snapshotFrom(value: unknown): SeoIssuesSnapshot {
  const raw = asRecord(value);
  if (!raw) return emptySnapshot();
  const rows = Array.isArray(raw.rows)
    ? raw.rows.flatMap((row) => {
        const normalized = normalizeRow(row);
        return normalized ? [normalized] : [];
      })
    : [];
  const outcome = raw.last_outcome;
  return {
    generated_at: typeof raw.generated_at === "string" ? raw.generated_at : null,
    complete: raw.complete === true,
    last_outcome:
      outcome === "success" || outcome === "incomplete"
        ? outcome
        : rows.length
          ? "success"
          : "never",
    last_run_at: typeof raw.last_run_at === "string" ? raw.last_run_at : null,
    counts: countsOf(rows),
    total: rows.length,
    rows,
  };
}

async function settingsOf(container: MedusaContainer) {
  return container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
}

export async function loadSeoIssuesSnapshot(
  container: MedusaContainer,
): Promise<SeoIssuesSnapshot> {
  const stored = await (await settingsOf(container)).getSetting<unknown>(ISSUES_KEY);
  return snapshotFrom(stored);
}

async function saveSetting(
  container: MedusaContainer,
  key: string,
  value: Record<string, unknown>,
) {
  const settings = await settingsOf(container);
  const [row] = await settings.listShopSettings({ key }, { take: 1 });
  if (row) await settings.updateShopSettings({ id: row.id, value });
  else await settings.createShopSettings({ key, value });
}

async function saveSnapshot(container: MedusaContainer, snapshot: SeoIssuesSnapshot) {
  await saveSetting(container, ISSUES_KEY, snapshot as unknown as Record<string, unknown>);
}

/**
 * Replaces the clock's whole value in one statement (the module's update merges JSON objects, so
 * a product back in stock would keep its old date; review of #1393 asked for no delete-then-create
 * window that could lose the clock).
 */
async function replaceSetting(container: MedusaContainer, key: string, value: StockClock) {
  const settings = await settingsOf(container);
  const [row] = await settings.listShopSettings({ key }, { take: 1 });
  if (row) await replaceSettingValue(container, row.id, value);
  else await settings.createShopSettings({ key, value });
}

/** The stored out-of-stock clock; anything that is not an id → calendar day is dropped. */
export function clockFrom(value: unknown): StockClock {
  const out: StockClock = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [id, day] of Object.entries(value as Record<string, unknown>)) {
    const valid = asDay(day);
    if (id && valid) out[id] = valid;
  }
  return out;
}

export async function loadStockClock(container: MedusaContainer): Promise<StockClock> {
  return clockFrom(await (await settingsOf(container)).getSetting<unknown>(CLOCK_KEY));
}

type Query = {
  graph: (args: {
    entity: string;
    fields: string[];
    pagination: { skip: number; take: number; order: Record<string, "ASC" | "DESC"> };
  }) => Promise<{ data: unknown[] }>;
};

async function readCatalogue(container: MedusaContainer, started: number) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY) as Query;
  // One budget for categories, brands and products together. Each reader continues the same clock.
  const pages = { pageSize: PAGE_SIZE, budgetMs: BUDGET_MS, started, now: () => Date.now() };

  const categories = await readAllPages(async (skip) => {
    const { data } = await query.graph({
      entity: "product_category",
      fields: ["id", "name", "is_active", "is_internal", "metadata"],
      pagination: { skip, take: PAGE_SIZE, order: { id: "ASC" } },
    });
    return data as CatalogueCategory[];
  }, pages);
  if (!categories.complete) return null;

  const brands = await readAllPages(async (skip) => {
    const page = await container
      .resolve<{
        listBrands(
          filters: object,
          config: object,
        ): Promise<{ id: string; name: string; is_active?: boolean | null; content?: unknown }[]>;
      }>(BRAND_MODULE)
      .listBrands(
        {},
        {
          select: ["id", "name", "is_active", "content"],
          take: PAGE_SIZE,
          skip,
          order: { id: "ASC" },
        },
      );
    return page.map((brand) => ({
      id: brand.id,
      name: brand.name,
      is_active: brand.is_active,
      content: asRecord(brand.content),
    }));
  }, pages);
  if (!brands.complete) return null;

  const products = await readAllPages(async (skip) => {
    const { data } = await query.graph({
      entity: "product",
      fields: [
        "id",
        "title",
        "description",
        "status",
        "thumbnail",
        "metadata",
        "images.metadata",
        "categories.id",
        "categories.name",
        "variants.id",
        "variants.manage_inventory",
      ],
      pagination: { skip, take: PAGE_SIZE, order: { id: "ASC" } },
    });
    return (data as CatalogueProduct[]).map((product) => ({
      ...product,
      metadata: asRecord(product.metadata),
      images: product.images ?? [],
      categories: product.categories ?? [],
      variants: product.variants ?? [],
    }));
  }, pages);
  if (!products.complete) return null;

  return { categories: categories.rows, brands: brands.rows, products: products.rows };
}

async function stockOfTracked(container: MedusaContainer, products: readonly CatalogueProduct[]) {
  const stock: Record<string, StockState> = {};
  const ids = products.filter(isTracked).map((product) => product.id);
  for (const page of chunks(ids, PAGE_SIZE)) {
    const states = await getStockState(container, page);
    for (const id of page) {
      const state = states[id]?.stock_state;
      if (state) stock[id] = state;
    }
  }
  return stock;
}

let running = false;

/** One report at a time per process. A second call gets null and does not start. */
export async function withIssuesLock<T>(run: () => Promise<T>): Promise<T | null> {
  if (running) return null;
  running = true;
  try {
    return await run();
  } finally {
    running = false;
  }
}

/**
 * Reads the whole catalogue, then writes the clock and replaces the snapshot.
 * A read that runs out of time keeps the previous rows and does not touch the clock.
 * Callers hold `withIssuesLock`. The run is audited once, with counts only.
 */
export async function runSeoIssuesReport(
  container: MedusaContainer,
  actor: AuditActor,
): Promise<SeoIssuesSnapshot> {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const at = new Date().toISOString();
  let after: Record<string, unknown> = { outcome: "failed" };
  try {
    const started = Date.now();
    const catalogue = await readCatalogue(container, started);
    if (!catalogue) {
      const previous = await loadSeoIssuesSnapshot(container);
      const incomplete: SeoIssuesSnapshot = {
        ...previous,
        complete: false,
        last_outcome: "incomplete",
        last_run_at: at,
      };
      await saveSnapshot(container, incomplete);
      after = {
        outcome: "incomplete",
        total: incomplete.total,
        counts: incomplete.counts,
        complete: false,
      };
      return incomplete;
    }

    // The catalogue is in memory. Finish the clock and the save even if this is past the budget:
    // stopping here would drop rows for a catalogue we already read in full.
    const today = dhakaDay();
    const stock = await stockOfTracked(container, catalogue.products);
    const previous = await loadStockClock(container);
    const { rows, clock } = assessSeoIssues({ ...catalogue, stock, today, clock: previous });
    // Its own setting, never the products (no product.updated, nothing a staff save can drop).
    await replaceSetting(container, CLOCK_KEY, clock);
    const snapshot: SeoIssuesSnapshot = {
      generated_at: at,
      complete: true,
      last_outcome: "success",
      last_run_at: at,
      counts: countsOf(rows),
      total: rows.length,
      rows,
    };
    await saveSnapshot(container, snapshot);
    after = {
      outcome: "success",
      total: snapshot.total,
      counts: snapshot.counts,
      complete: true,
    };
    return snapshot;
  } finally {
    try {
      await recordAudit(container, {
        actor,
        action: "seo.issues.run",
        entity_type: "seo",
        entity_id: "issues",
        after,
        source: actor.user_id ? "medusa" : "system",
      });
    } catch (err) {
      logger.error(`[audit] ALERT seo.issues.run not recorded: ${(err as Error).name}`);
    }
  }
}
