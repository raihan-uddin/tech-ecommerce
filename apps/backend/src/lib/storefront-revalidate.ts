import type { Logger, MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { flushPurge, purgesSettled } from "./cloudflare-purge";
import { inFlight } from "./in-flight";
import { queueIndexNow } from "./indexnow";
import { revalidateStorefront, revalidationsSettled } from "./settings/revalidate";

/**
 * Stock and price changes reach the storefront at once (#737, ADR 0006): the affected
 * `product:<handle>` tags plus `listing` are revalidated through the same signed call as settings.
 * Changes are collected for a short moment, so a batch (the go-live stock count, a loader price
 * refresh) becomes a few calls instead of one per inventory level.
 *
 * The pages that list the products go along as `paths` (#23, #1098): their category pages, those
 * categories' price lists and their brand pages. The storefront turns them into URLs for the
 * Cloudflare purge.
 */
export const REVALIDATE_DELAY_MS = 1000;
const MAX_TAGS = 100; // the storefront route accepts at most 100 tags per call
const MAX_PATHS = 100; // and at most 100 paths

const pending = new Set<string>();
const pendingPaths = new Set<string>();
const pendingIds = new Set<string>(); // product ids, for one brand lookup per batch
let scope: MedusaContainer | null = null;
let timer: NodeJS.Timeout | null = null;
let logger: Logger | null = null;

const flushes = inFlight();

/** Sends what is queued now (also used by tests). */
export const flushRevalidation = () => flushes.track(sendQueued());

async function sendQueued() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (!pending.size || !logger || !scope) return;
  const handles = [...pending];
  const listed = [...pendingPaths];
  const ids = [...pendingIds];
  pending.clear();
  pendingPaths.clear();
  pendingIds.clear();
  const paths = [...listed, ...(await brandPaths(scope, ids))];
  const calls = Math.max(
    Math.ceil(handles.length / (MAX_TAGS - 1)),
    Math.ceil(paths.length / MAX_PATHS),
  );
  for (let c = 0; c < calls; c++) {
    const chunk = handles.slice(c * (MAX_TAGS - 1), (c + 1) * (MAX_TAGS - 1));
    await revalidateStorefront(
      {
        tags: ["listing", ...chunk.map((h) => `product:${h}`)],
        paths: paths.slice(c * MAX_PATHS, (c + 1) * MAX_PATHS),
      },
      logger,
    );
  }
}

/** Docker kills a stopping container after 20 s (stop_grace_period, infra/compose.prod.yaml). */
const SHUTDOWN_MS = 6000;

/**
 * Before the process stops: the changes still waiting here and for the Cloudflare purge are sent,
 * otherwise a deploy just after a price change would leave the old page (called by the
 * shop-settings module's shutdown hook). A send already under way is waited for too. Best effort
 * within SHUTDOWN_MS. Never throws.
 *
 * One SIGTERM runs Medusa's shutdown twice, some ms apart (a dependency sends the signal again),
 * and the first run to end stops the process: both calls wait for the same send.
 */
export function sendWaitingChanges(): Promise<void> {
  return (stopping ??= sendAll().finally(() => (stopping = undefined)));
}
let stopping: Promise<void> | undefined;

async function everythingSent() {
  await flushRevalidation();
  await flushes.settled();
  await revalidationsSettled();
  await flushPurge();
  await purgesSettled();
}

async function sendAll() {
  let limit: NodeJS.Timeout | undefined;
  const sent = await Promise.race([
    everythingSent().then(
      () => true,
      () => false,
    ),
    new Promise<false>((resolve) => {
      limit = setTimeout(() => resolve(false), SHUTDOWN_MS);
    }),
  ]);
  clearTimeout(limit);
  if (!sent) logger?.warn("[revalidate] stopped before every waiting change was sent");
}

type Category = { id: string; mpath?: string | null };

/**
 * Storefront paths of the category pages that list a product: "/top" for a top-level category,
 * "/top/child" and "/top" below it. Deeper categories have no page of their own; their products
 * show on the two levels above (the storefront's two-level category tree, issue 750).
 */
export function categoryPaths(cats: Category[], handleOf: (id: string) => string | undefined) {
  const out = new Set<string>();
  for (const c of cats) {
    const chain = (c.mpath || c.id).split(".").filter(Boolean);
    if (chain[chain.length - 1] !== c.id) chain.push(c.id);
    const [top, second] = chain.map(handleOf);
    if (!top) continue;
    out.add(`/${top}`);
    if (chain.length > 1 && second) out.add(`/${top}/${second}`);
  }
  return [...out];
}

/** Where else a product is listed: the price lists of its categories' pages (#1098). */
export function priceListPaths(catPaths: string[]) {
  return [...new Set(catPaths.map((p) => `/price-list/${p.split("/").pop()}`))];
}

/** The brand pages of these products (#1098). Best effort: without them the edge TTL applies. */
async function brandPaths(container: MedusaContainer, ids: string[]): Promise<string[]> {
  try {
    const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "product",
      fields: ["id", "brand.handle"],
      filters: { id: ids },
    });
    const handles = (data as { brand?: { handle?: string | null } | null }[]).map(
      (p) => p.brand?.handle,
    );
    return [...new Set(handles)].flatMap((h) => (h ? [`/brand/${h}`] : []));
  } catch (err) {
    logger?.warn(`[revalidate] brand lookup failed: ${(err as Error).message}`);
    return [];
  }
}

type IndexNowProduct = {
  handle?: string | null;
  status?: string | null;
  thumbnail?: string | null;
  metadata?: Record<string, unknown> | null;
};

/**
 * Whether search engines may index the product page: published, not hidden from Google and with
 * a photo. The storefront's own rule (`productNoindex` in apps/storefront/src/lib/catalog/
 * products.ts), which the product page's robots tag and the sitemap use; keep the two in step.
 * A deleted product with an indexable record is kept: the engines should see it is gone.
 */
export function productIndexable(p: IndexNowProduct): boolean {
  const meta = p.metadata ?? {};
  return (
    p.status === "published" &&
    meta.seo_noindex !== true &&
    meta.needs_photo !== true &&
    Boolean(p.thumbnail)
  );
}

/** Bangla pages live under /bn (technical-seo-spec §2). */
const BN_PREFIX = "/bn";

/**
 * The URLs to ping IndexNow with (issue 523): indexable product pages in English only (/bn
 * product pages stay noindex until translated, HANDOFF §2) and their category pages in English
 * and Bangla. Nothing when no product is indexable: a noindex product's change is not news.
 */
export function indexNowUrls(
  products: IndexNowProduct[],
  catPaths: string[],
  origin: string,
): string[] {
  const indexable = products.filter((p) => p.handle && productIndexable(p));
  if (!indexable.length) return [];
  const base = origin.replace(/\/$/, "");
  return [
    ...indexable.map((p) => `${base}/${p.handle}`),
    ...catPaths.flatMap((path) => [`${base}${path}`, `${base}${BN_PREFIX}${path}`]),
  ];
}

/** Queues the products' pages, their category pages and the listings. Never throws. */
export async function revalidateProducts(container: MedusaContainer, productIds: string[]) {
  const ids = [...new Set(productIds.filter(Boolean))];
  if (!ids.length) return;
  scope = container;
  logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    const productModule = container.resolve(Modules.PRODUCT);
    const products = await productModule.listProducts(
      { id: ids },
      {
        select: ["handle", "status", "thumbnail", "metadata", "categories.id", "categories.mpath"],
        relations: ["categories"],
        withDeleted: true,
      },
    );
    const cats = products.flatMap((p) => (p.categories ?? []) as Category[]);
    const ancestorIds = [...new Set(cats.flatMap((c) => (c.mpath || c.id).split(".")))];
    const handles = new Map<string, string>();
    // Only active, public categories have a page search engines may see (IndexNow, issue 523).
    const publicHandles = new Map<string, string>();
    if (ancestorIds.length) {
      const rows = await productModule.listProductCategories(
        { id: ancestorIds },
        { select: ["id", "handle", "is_active", "is_internal"] },
      );
      for (const r of rows) {
        handles.set(r.id, r.handle);
        if (r.is_active && !r.is_internal) publicHandles.set(r.id, r.handle);
      }
    }
    for (const p of products) if (p.handle) pending.add(p.handle);
    const paths = categoryPaths(cats, (id) => handles.get(id));
    for (const path of [...paths, ...priceListPaths(paths)]) pendingPaths.add(path);
    for (const id of ids) pendingIds.add(id);
    if (process.env.STOREFRONT_URL) {
      const publicPaths = categoryPaths(
        cats.filter((c) => publicHandles.has(c.id)),
        (id) => publicHandles.get(id),
      );
      queueIndexNow(container, indexNowUrls(products, publicPaths, process.env.STOREFRONT_URL));
    }
  } catch (err) {
    logger.warn(`[revalidate] product lookup failed: ${(err as Error).message}`);
    return;
  }
  timer ??= setTimeout(() => void flushRevalidation(), REVALIDATE_DELAY_MS);
}

/** Drops one category's own page (text, SEO, filters changed), here and at the edge (#1098). */
export async function revalidateCategory(
  container: MedusaContainer,
  category: { id: string; handle: string },
  tags: string[] = [],
) {
  const log = container.resolve<Logger>(ContainerRegistrationKeys.LOGGER);
  let paths: string[] = [];
  try {
    const module = container.resolve(Modules.PRODUCT);
    const cat = (await module.retrieveProductCategory(category.id, {
      select: ["id", "mpath"],
    })) as Category;
    const chain = (cat.mpath || cat.id).split(".").filter(Boolean);
    const rows = await module.listProductCategories({ id: chain }, { select: ["id", "handle"] });
    paths = categoryPaths([cat], (id) => rows.find((r) => r.id === id)?.handle).slice(-1);
  } catch (err) {
    log.warn(`[revalidate] category lookup failed: ${(err as Error).message}`);
  }
  await revalidateStorefront(
    { tags: [...tags, `category:${category.handle}`], paths: [...paths, ...priceListPaths(paths)] },
    log,
  );
}

/**
 * IndexNow for one category page after its text or SEO changed (issue 523): its own page in
 * English and Bangla, only while it lists a published indexable product (an empty category page
 * is noindex). Never throws.
 */
export async function indexNowCategory(container: MedusaContainer, categoryId: string) {
  const origin = process.env.STOREFRONT_URL;
  if (!origin) return;
  try {
    const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "product_category",
      fields: ["id", "mpath", "is_active", "is_internal", "products.*"],
      filters: { id: categoryId },
    });
    const cat = data[0] as
      | (Category & { is_active?: boolean; is_internal?: boolean; products?: IndexNowProduct[] })
      | undefined;
    if (!cat?.is_active || cat.is_internal) return;
    if (!(cat.products ?? []).some(productIndexable)) return;
    const chain = (cat.mpath || cat.id).split(".").filter(Boolean);
    const rows = await container
      .resolve(Modules.PRODUCT)
      .listProductCategories(
        { id: chain },
        { select: ["id", "handle", "is_active", "is_internal"] },
      );
    // A parent that is hidden hides the child's page path too.
    const handleOf = (id: string) => {
      const r = rows.find((row) => row.id === id);
      return r?.is_active && !r.is_internal ? r.handle : undefined;
    };
    const own = categoryPaths([cat], handleOf).at(-1);
    if (!own) return;
    const base = origin.replace(/\/$/, "");
    queueIndexNow(container, [`${base}${own}`, `${base}${BN_PREFIX}${own}`]);
  } catch (err) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn(`[indexnow] category lookup failed: ${(err as Error).message}`);
  }
}
