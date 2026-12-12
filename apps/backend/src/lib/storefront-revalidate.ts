import type { Logger, MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { revalidateStorefront } from "./settings/revalidate";

/**
 * Stock and price changes reach the storefront at once (#737, ADR 0006): the affected
 * `product:<handle>` tags plus `listing` are revalidated through the same signed call as settings.
 * Changes are collected for a short moment, so a batch (the go-live stock count, a loader price
 * refresh) becomes a few calls instead of one per inventory level.
 *
 * The products' category pages go along as `paths` (#23): the storefront turns them into URLs
 * for the Cloudflare purge.
 */
export const REVALIDATE_DELAY_MS = 1000;
const MAX_TAGS = 100; // the storefront route accepts at most 100 tags per call
const MAX_PATHS = 100; // and at most 100 paths

const pending = new Set<string>();
const pendingPaths = new Set<string>();
let timer: NodeJS.Timeout | null = null;
let logger: Logger | null = null;

/** Sends what is queued now (also used by tests). */
export async function flushRevalidation() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (!pending.size || !logger) return;
  const handles = [...pending];
  const paths = [...pendingPaths];
  pending.clear();
  pendingPaths.clear();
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

/** Queues the products' pages, their category pages and the listings. Never throws. */
export async function revalidateProducts(container: MedusaContainer, productIds: string[]) {
  const ids = [...new Set(productIds.filter(Boolean))];
  if (!ids.length) return;
  logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    const productModule = container.resolve(Modules.PRODUCT);
    const products = await productModule.listProducts(
      { id: ids },
      {
        select: ["handle", "categories.id", "categories.mpath"],
        relations: ["categories"],
        withDeleted: true,
      },
    );
    const cats = products.flatMap((p) => (p.categories ?? []) as Category[]);
    const ancestorIds = [...new Set(cats.flatMap((c) => (c.mpath || c.id).split(".")))];
    const handles = new Map<string, string>();
    if (ancestorIds.length) {
      const rows = await productModule.listProductCategories(
        { id: ancestorIds },
        { select: ["id", "handle"] },
      );
      for (const r of rows) handles.set(r.id, r.handle);
    }
    for (const p of products) if (p.handle) pending.add(p.handle);
    for (const path of categoryPaths(cats, (id) => handles.get(id))) pendingPaths.add(path);
  } catch (err) {
    logger.warn(`[revalidate] product lookup failed: ${(err as Error).message}`);
    return;
  }
  timer ??= setTimeout(() => void flushRevalidation(), REVALIDATE_DELAY_MS);
}
