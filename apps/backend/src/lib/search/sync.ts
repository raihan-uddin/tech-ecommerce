import type { MedusaContainer } from "@medusajs/framework/types";
import { catalogueChanged } from "../builder/catalogue-version";
import { buildSearchDocuments } from "./documents";
import {
  allDocumentIds,
  deleteDocuments,
  meiliConfig,
  updateSettings,
  upsertDocuments,
  type MeiliConfig,
} from "./meili";
import { outOfStockListing } from "../stock-state";
import { indexSettings, rankingRules } from "./settings";

const BATCH = 500;

async function upsertAll(cfg: MeiliConfig, docs: object[]) {
  for (let i = 0; i < docs.length; i += BATCH) await upsertDocuments(cfg, docs.slice(i, i + BATCH));
}

/**
 * Re-indexes these products: published ones are upserted, the rest removed. Idempotent, so any
 * event may trigger it any number of times. No-op when search is not configured.
 */
export async function syncSearchProducts(
  container: MedusaContainer,
  productIds: string[],
  cfg = meiliConfig(),
) {
  // Whatever re-indexes a product (attributes, call for price, quantity prices, brand, a flash
  // deal's start or end) also changed a Package Builder part (issue 1582).
  catalogueChanged();
  const ids = [...new Set(productIds.filter(Boolean))];
  if (!cfg || !ids.length) return { upserted: 0, removed: 0 };
  const { docs, remove } = await buildSearchDocuments(container, ids);
  await upsertAll(cfg, docs);
  await deleteDocuments(cfg, remove);
  return { upserted: docs.length, removed: remove.length };
}

/**
 * Full reindex: applies the index settings, upserts every published product and removes every
 * other document. Idempotent; safe to run at any time (the scoped key cannot swap indexes, so
 * this updates in place: search keeps working throughout).
 */
export async function reindexSearch(container: MedusaContainer, cfg = meiliConfig()) {
  catalogueChanged();
  if (!cfg)
    throw new Error("Search is not configured: set MEILISEARCH_HOST and MEILISEARCH_API_KEY");
  await updateSettings(cfg, indexSettings(undefined, await outOfStockListing(container)));
  const { docs } = await buildSearchDocuments(container);
  await upsertAll(cfg, docs);
  const keep = new Set(docs.map((d) => d.id));
  const stale = (await allDocumentIds(cfg)).filter((id) => !keep.has(id));
  await deleteDocuments(cfg, stale);
  return { indexed: docs.length, removed: stale.length };
}

/**
 * The shop's listing order changed (issue 817): only the ranking rules follow it, so the
 * documents stay as they are. No-op when search is not configured.
 */
export async function applyListingOrder(container: MedusaContainer, cfg = meiliConfig()) {
  if (!cfg) return;
  await updateSettings(cfg, { rankingRules: rankingRules(await outOfStockListing(container)) });
}
