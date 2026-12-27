import type { Logger, MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { catalogueChanged } from "../builder/catalogue-version";
import { JOB_ALERT } from "../job-alerts";
import { buildSearchDocuments } from "./documents";
import {
  allDocumentIds,
  deleteDocuments,
  meili,
  meiliConfig,
  MeiliError,
  noAnswer,
  searchHealthy,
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

/** With more refused products than this in one run, the trouble is not the products'. */
export const MAX_REFUSED = 20;

/**
 * Writes the documents and returns the ones the search server refuses (issue 2199). It takes or
 * refuses a write as a whole, so a refused one is halved until the refused product is alone.
 * Trouble of the server itself (no answer, a wrong key, an error of its own, not healthy) ends
 * the run at once, and so does the refusal after `MAX_REFUSED`.
 */
export async function writeDocuments(cfg: MeiliConfig, docs: { id: string }[]) {
  const refused: { id: string; error: string }[] = [];
  const write = async (part: { id: string }[]): Promise<void> => {
    try {
      await upsertDocuments(cfg, part);
    } catch (err) {
      if (!(err instanceof MeiliError) || err.type === "internal" || noAnswer(err)) throw err;
      if (!(await searchHealthy(cfg))) throw err;
      if (part.length > 1) {
        const half = Math.ceil(part.length / 2);
        await write(part.slice(0, half));
        await write(part.slice(half));
        return;
      }
      if (refused.length === MAX_REFUSED)
        throw new MeiliError(
          `more than ${MAX_REFUSED} products refused, the first: ${refused[0]!.error}`,
        );
      refused.push({ id: part[0]!.id, error: err.message });
    }
  };
  for (let i = 0; i < docs.length; i += BATCH) await write(docs.slice(i, i + BATCH));
  return refused;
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
 *
 * `settingsLast` (the `search-settings` job): the documents are written before the settings, so
 * an index that has the wanted settings also has every document; a run that stopped halfway
 * still differs and is repeated.
 *
 * A product the search server refuses does not stop the run (issue 2199): the others are
 * written, its older document stays, and its id comes back in `refused` with a warning in the
 * log. The caller reports it (`alertRefused`). More than `MAX_REFUSED` of them end the run
 * with an error, and with `settingsLast` the settings stay as they were.
 */
export async function reindexSearch(
  container: MedusaContainer,
  cfg = meiliConfig(),
  { settingsLast = false }: { settingsLast?: boolean } = {},
) {
  catalogueChanged();
  if (!cfg)
    throw new Error("Search is not configured: set MEILISEARCH_HOST and MEILISEARCH_API_KEY");
  const settings = indexSettings(undefined, await outOfStockListing(container));
  if (!settingsLast) await updateSettings(cfg, settings);
  const { docs } = await buildSearchDocuments(container);
  const refused = await writeDocuments(cfg, docs);
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  for (const { id, error } of refused)
    logger.warn(`[search] a product that the full reindex cannot write: ${id}: ${error}`);
  const keep = new Set(docs.map((d) => d.id));
  const stale = (await allDocumentIds(cfg)).filter((id) => !keep.has(id));
  await deleteDocuments(cfg, stale);
  if (settingsLast) await updateSettings(cfg, settings);
  return {
    indexed: docs.length - refused.length,
    removed: stale.length,
    refused: refused.map((r) => r.id),
  };
}

type Reindexed = Awaited<ReturnType<typeof reindexSearch>>;

/** At most this many ids in one line; the warnings in the log name every one. */
const MAX_IDS = 10;

/** What a full reindex could not write: numbers and product ids only. */
export function refusedLine({ indexed, refused }: Reindexed) {
  const more = refused.length > MAX_IDS ? ` and ${refused.length - MAX_IDS} more` : "";
  return (
    `${indexed} products written, ${refused.length} not written: ` +
    `ids=${refused.slice(0, MAX_IDS).join(",")}${more}`
  );
}

/** One line for the owner (infra/scripts/log-alerts.sh emails it) when products were refused. */
export function alertRefused(logger: Logger, run: string, result: Reindexed) {
  if (result.refused.length) logger.error(`${JOB_ALERT} search: ${run}: ${refusedLine(result)}`);
}

/**
 * The shop's listing order changed (issue 817): only the ranking rules follow it, so the
 * documents stay as they are. No-op when search is not configured.
 */
export async function applyListingOrder(container: MedusaContainer, cfg = meiliConfig()) {
  if (!cfg) return;
  await updateSettings(cfg, { rankingRules: rankingRules(await outOfStockListing(container)) });
}

/** Lists Meilisearch keeps in the order given; it sorts every other list of names. */
const ORDERED = new Set(["searchableAttributes", "rankingRules"]);

/** Everything in `want` is in `got`; `got` may hold more (Meilisearch adds its defaults). */
function holds(want: unknown, got: unknown, ordered = false): boolean {
  if (Array.isArray(want)) {
    if (!Array.isArray(got) || got.length !== want.length) return false;
    const [a, b] = ordered ? [want, got] : [[...want].sort(), [...got].sort()];
    return a.every((v, i) => v === b[i]);
  }
  if (!want || typeof want !== "object") return want === got;
  if (!got || typeof got !== "object") return false;
  return Object.entries(want).every(([k, v]) =>
    holds(v, (got as Record<string, unknown>)[k], ORDERED.has(k)),
  );
}

/**
/** The settings this version wants for this shop. */
export async function wantedSearchSettings(container: MedusaContainer) {
  return indexSettings(undefined, await outOfStockListing(container));
}

/**
 * Whether the index has the settings this version wants (issues 2103, 2104). False after an
 * update that changed them (a new searchable field, new synonyms) and when there is no index:
 * the `search-settings` job then rebuilds it, so an update needs no step by hand.
 */
export async function searchSettingsApplied(
  cfg: MeiliConfig,
  want: Awaited<ReturnType<typeof wantedSearchSettings>>,
) {
  const got = await meili<{ synonyms?: Record<string, string[]> }>(
    cfg,
    "GET",
    `/indexes/${encodeURIComponent(cfg.index)}/settings`,
  ).catch((e: Error) => {
    if (/→ 404/.test(e.message)) return null; // no index yet
    throw e;
  });
  return (
    !!got &&
    holds(want, got) &&
    // A synonym taken out of the list must go too.
    Object.keys(got.synonyms ?? {}).length === Object.keys(want.synonyms).length
  );
}
