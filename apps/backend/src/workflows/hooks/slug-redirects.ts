import {
  createProductCategoriesWorkflow,
  createProductsWorkflow,
  updateProductCategoriesStepId,
  updateProductCategoriesWorkflow,
  updateProductCategoriesWorkflowId,
  updateProductsStepId,
  updateProductsWorkflowId,
} from "@medusajs/medusa/core-flows";
import { WorkflowManager } from "@medusajs/framework/orchestration";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import { StepResponse } from "@medusajs/framework/workflows-sdk";
import { currentAuditActor } from "../../lib/audit/actor";
import type { AuditInput } from "../../lib/audit/record";
import { listFilterPageViews } from "../../lib/filter-pages";
import { photosChange } from "../../lib/product-photo-lock";
import { descriptionOutdatesStatus } from "../../lib/product-text-guard";
import {
  categoryIsPublic,
  categoryPublicPaths,
  categoryRedirectMoves,
  normalizeRedirectPath,
  type CategoryHandleRow,
  type RedirectPair,
  type RedirectRow,
} from "../../lib/redirects";
import { shippingProfilesToAdd } from "../../lib/shop-shipping-profile";
import { BRAND_MODULE } from "../../modules/brand";
import type BrandModuleService from "../../modules/brand/service";
import { REDIRECT_MODULE } from "../../modules/redirect";
import type RedirectModuleService from "../../modules/redirect/service";
import {
  MAX_REDIRECTS,
  syncSlugRedirects,
  undoSlugRedirects,
  type SlugRedirectUndo,
} from "../redirect/redirect-admin";

// Automatic 301 redirects on product and category slug changes (issue 852 / #261):
// - Product updates: wraps `update-products` step invoke to read `prevProducts` from its
//   compensation payload (zero extra DB queries), then applies the redirect sync inside the
//   `productsUpdated` workflow hook (composed with `product-brand.ts`, since Medusa allows one
//   handler per hook name).
// - The same wrapper compares the descriptions, and the hook clears an outdated `content_status`
//   mark (issue 1739): `clearOutdatedContentMarks` below.
// - Category updates: snapshots the category tree before `update-product-categories` runs whenever
//   `handle`, `parent_category_id`, `is_active` or `is_internal` is touched, then applies redirects
//   for the category, every moved child, and curated brand landing pages inside `categoriesUpdated`.
// - A redirect is removed only when the destination is actually public (issue 1042): a published
//   product, or a category that is active and not hidden (and whose ancestors are too).
// - Product and category creates: same rule. A draft does not free the path.
//
// Medusa 2.23 has no public hook that receives the old and the new handle. `productsUpdated` and
// `categoriesUpdated` only see the new rows, and the `product.updated` event only carries `{ id }`.
// The old handle lives in this step's private compensation payload, so the patch below stays.
// If a Medusa upgrade moves that payload, boot throws instead of silently stopping redirects.

/** Named in the boot error so a failed attach points at this file (issue 1042). */
const FILE = "apps/backend/src/workflows/hooks/slug-redirects.ts";

type StepHandler = {
  invoke: (args: StepArgs) => Promise<unknown>;
  compensate?: (args: StepArgs) => Promise<unknown>;
};

type StepArgs = {
  container: MedusaContainer;
  payload?: unknown;
  /** What the steps before this one returned, by step id. */
  invoke?: Record<string, unknown>;
  context?: { transactionId?: string };
  transaction?: { getFlow?: () => { runId?: string } };
};

/** A product whose `content_status` no longer describes its text, and the mark it had. */
export type ContentMark = { id: string; mark: unknown };
type PendingProductDiff = { moves: RedirectPair[]; livePaths: string[] };

const WRAPPED = Symbol.for("technova.slugRedirects.wrapped");
const pendingProductDiffs = new Map<string, PendingProductDiff>();
const pendingContentMarks = new Map<string, ContentMark[]>();
const pendingProfileChanges = new Map<string, string[]>();
const pendingPhotoChanges = new Map<string, string[]>();
const pendingCategoryTrees = new Map<string, CategoryHandleRow[]>();

function runKey(args: {
  runId?: string;
  transactionId?: string;
  context?: { transactionId?: string };
  transaction?: { getFlow?: () => { runId?: string } };
}): string {
  return (
    args.runId ??
    args.transaction?.getFlow?.()?.runId ??
    args.transactionId ??
    args.context?.transactionId ??
    ""
  );
}

type ProductSnap = {
  id?: string;
  handle?: string | null;
  status?: string | null;
  description?: string | null;
  metadata?: Record<string, unknown> | null;
};

/**
 * The workflow step this hook wraps. Throws at boot when Medusa no longer exposes `handlers_`
 * or the step's invoke, and when `StepResponse.toJSON()` loses the fields the wrapper reads.
 * `workflow` is the real registration unless a test passes a stand-in.
 */
export function requireStepHandler(
  workflowId: string,
  stepId: string,
  workflow: unknown = WorkflowManager.getWorkflow(workflowId),
): StepHandler {
  const handlers = (workflow as { handlers_?: unknown } | undefined)?.handlers_;
  if (!(handlers instanceof Map)) {
    throw new Error(
      `${FILE}: workflow "${workflowId}" has no handlers_ map. Medusa's private step map changed, so automatic slug redirects cannot attach.`,
    );
  }
  const handler = handlers.get(stepId) as { invoke?: unknown; compensate?: unknown } | undefined;
  if (!handler || typeof handler.invoke !== "function") {
    throw new Error(
      `${FILE}: workflow "${workflowId}" is missing an invoke handler for step "${stepId}". Automatic slug redirects cannot attach.`,
    );
  }
  const sample = new StepResponse([], { prevProducts: [] }).toJSON() as Record<string, unknown>;
  if (!("output" in sample) || !("compensateInput" in sample)) {
    throw new Error(
      `${FILE}: StepResponse.toJSON() no longer has "output" and "compensateInput". Automatic slug redirects cannot read the old handle.`,
    );
  }
  return handler as StepHandler;
}

/** Workflow input, whether the orchestrator nested it under `payload.data` or left it on top. */
function stepInput(payload: unknown): Record<string, unknown> | undefined {
  if (!payload || typeof payload !== "object") return undefined;
  const obj = payload as { data?: unknown; update?: unknown; products?: unknown };
  if ("update" in obj || "products" in obj) return obj as Record<string, unknown>;
  if (obj.data && typeof obj.data === "object") return obj.data as Record<string, unknown>;
  return obj as Record<string, unknown>;
}

/** The product writes of an `update-products` call: one per product, or one for a selector. */
function productWrites(payload: unknown): Record<string, unknown>[] {
  const input = stepInput(payload);
  const products = input?.products;
  const update = input?.update;
  return [
    ...(Array.isArray(products) ? products : []),
    ...(update && typeof update === "object" ? [update] : []),
  ] as Record<string, unknown>[];
}

/**
 * The products whose mark is about the text this update replaced (`descriptionOutdatesStatus`).
 * `prev` has only the fields the update sent: without metadata in it, the stored mark is the one
 * in `next`, the product after the update.
 */
export function outdatedContentMarks(
  payload: unknown,
  prev: ProductSnap[],
  next: ProductSnap[],
): ContentMark[] {
  const writes = productWrites(payload).filter((w) => w && "description" in w);
  if (!writes.length) return [];
  const writeById = new Map(writes.map((w) => [w.id, w]));
  const prevById = new Map(prev.map((p) => [p.id, p]));
  return next.flatMap(({ id, metadata }) => {
    // A selector update is one write without an id, for every product it matched.
    const write = writeById.get(id) ?? writeById.get(undefined);
    const old = prevById.get(id);
    if (!id || !old) return [];
    const stored = "metadata" in old ? old.metadata : metadata;
    return descriptionOutdatesStatus({ description: old.description, metadata: stored }, write)
      ? [{ id, mark: stored!.content_status }]
      : [];
  });
}

/** The products of which this update sets `field`, also to null. */
function productsSetting(field: string, payload: unknown, next: ProductSnap[]): string[] {
  const writes = productWrites(payload).filter((w) => w?.[field] !== undefined);
  const ids = new Set(writes.map((w) => w.id));
  // A selector update is one write without an id, for every product it matched.
  return next.flatMap(({ id }) => (id && (ids.has(id) || ids.has(undefined)) ? [id] : []));
}

function productSnapshots(res: unknown): { prev: ProductSnap[]; next: ProductSnap[] } {
  const body = (
    res as {
      output?: { output?: unknown; compensateInput?: { prevProducts?: unknown } };
    } | null
  )?.output;
  const next = body?.output;
  const prev = body?.compensateInput?.prevProducts;
  if (!Array.isArray(next) || !Array.isArray(prev)) {
    throw new Error(
      `${FILE}: update-products returned an unexpected shape (expected output.output and compensateInput.prevProducts arrays). Automatic slug redirects cannot read the old handle.`,
    );
  }
  return { prev: prev as ProductSnap[], next: next as ProductSnap[] };
}

const CATEGORY_SELECT = ["id", "handle", "parent_category_id", "is_active", "is_internal"] as const;

// 1. Capture pre-update product handles from `updateProductsStep`'s compensation data.
const updateProductsHandler = requireStepHandler(updateProductsWorkflowId, updateProductsStepId);
if (!(updateProductsHandler as Record<symbol, boolean>)[WRAPPED]) {
  (updateProductsHandler as Record<symbol, boolean>)[WRAPPED] = true;
  const origInvoke = updateProductsHandler.invoke;
  updateProductsHandler.invoke = async (args: StepArgs) => {
    const res = await origInvoke(args);
    const { prev, next } = productSnapshots(res);
    const touchesStatus = productWrites(args.payload).some((row) => row && "status" in row);
    const prevById = new Map(prev.filter((p) => p.id).map((p) => [p.id as string, p]));
    const moves: RedirectPair[] = [];
    const livePaths: string[] = [];
    for (const p of next) {
      if (!p.id || typeof p.handle !== "string" || !p.handle) continue;
      const old = prevById.get(p.id);
      const oldHandle = typeof old?.handle === "string" ? old.handle : undefined;
      const handleChanged = Boolean(oldHandle && oldHandle !== p.handle);
      if (handleChanged && oldHandle) {
        moves.push({ from_path: `/${oldHandle}`, to_path: `/${p.handle}` });
      }
      // Free the path only for a published product, and only when this update changed the handle
      // or the status. A title edit of a live product must not scan the redirect table.
      const statusChanged = old?.status != null && old.status !== p.status;
      const published = p.status === "published";
      if (published && (handleChanged || statusChanged || touchesStatus)) {
        const live = normalizeRedirectPath(`/${p.handle}`);
        if (live) livePaths.push(live);
      }
    }
    const key = runKey(args);
    if (key && (moves.length || livePaths.length))
      pendingProductDiffs.set(key, { moves, livePaths });
    const marks = outdatedContentMarks(args.payload, prev, next);
    if (key && marks.length) pendingContentMarks.set(key, marks);
    // Set or taken away (issue 1876).
    const profiles = productsSetting("shipping_profile_id", args.payload, next);
    if (key && profiles.length) pendingProfileChanges.set(key, profiles);
    const photos = productsSetting("images", args.payload, next);
    if (key && photos.length) pendingPhotoChanges.set(key, photos);
    return res;
  };
  if (updateProductsHandler.compensate) {
    const origCompensate = updateProductsHandler.compensate;
    updateProductsHandler.compensate = async (args: StepArgs) => {
      pendingProductDiffs.delete(runKey(args));
      pendingContentMarks.delete(runKey(args));
      pendingProfileChanges.delete(runKey(args));
      pendingPhotoChanges.delete(runKey(args));
      return origCompensate(args);
    };
  }
}

/**
 * Called from `updateProductsWorkflow.hooks.productsUpdated` (shared with `product-brand.ts`).
 * Applies any pending product handle-change redirects and returns undo data for compensation.
 */
export async function applyPendingProductSlugRedirects(
  container: MedusaContainer,
  ctx: { runId?: string; transactionId?: string },
): Promise<SlugRedirectUndo | undefined> {
  const key = runKey(ctx);
  const diff = pendingProductDiffs.get(key);
  pendingProductDiffs.delete(key);
  if (!diff) return undefined;
  return syncSlugRedirects(container, {
    moves: diff.moves,
    livePaths: diff.livePaths,
    actor: currentAuditActor(),
  });
}

/** Called from the same hook, before it writes anything: `shippingProfilesToAdd`. */
export async function pendingShippingProfiles(
  container: MedusaContainer,
  ctx: { runId?: string; transactionId?: string; parentStepIdempotencyKey?: string },
  products: { id: string; title: string }[],
) {
  const key = runKey(ctx);
  const ids = pendingProfileChanges.get(key) ?? [];
  pendingProfileChanges.delete(key);
  return shippingProfilesToAdd(
    container,
    products.filter((p) => ids.includes(p.id)),
    !!ctx.parentStepIdempotencyKey,
  );
}

/**
 * Called first from the same hook: moves `updated_at` of the products whose photos this update
 * wrote on once more (`photosChange`, issue 2480).
 */
export async function photosWritten(
  container: MedusaContainer,
  ctx: { runId?: string; transactionId?: string },
): Promise<void> {
  const key = runKey(ctx);
  const ids = pendingPhotoChanges.get(key);
  pendingPhotoChanges.delete(key);
  if (ids) await photosChange(container, ids);
}

/** Sent with the activity log entry as its data; `subscribers/content-marks-cleared.ts` writes it. */
export const CONTENT_MARKS_CLEARED = "product.content_marks_cleared";
/** Most product ids one entry names; `count` is always the full number. */
export const MAX_AUDITED_MARKS = 200;

/** The activity log entry for the marks one update cleared: the products under their old mark. */
export function contentMarksEntry(marks: ContentMark[]): Omit<AuditInput, "actor"> {
  const was: Record<string, string[]> = {};
  for (const { id, mark } of marks.slice(0, MAX_AUDITED_MARKS)) (was[String(mark)] ??= []).push(id);
  return {
    action: "product.content_mark.clear",
    entity_type: "product",
    // One product: the entry is part of that product's own history.
    entity_id: marks.length === 1 ? marks[0]!.id : null,
    before: { content_status: was },
    after: { content_status: null, count: marks.length, reason: "description changed" },
  };
}

type HookRun = { runId?: string; transactionId?: string; eventGroupId?: string };

/**
 * Called from `updateProductsWorkflow.hooks.productsUpdated`, so every writer of a description
 * follows one rule: the core product routes, the batch route, Medusa's CSV import and our own
 * workflows. Clears the outdated marks with one update for all products (metadata is merged and
 * `""` removes the key) and returns them for the undo; no outdated mark = no query.
 * `approved`: the caller knows the new text was approved, so the mark it sends counts.
 */
export async function clearOutdatedContentMarks(
  container: MedusaContainer,
  ctx: HookRun,
  approved = false,
): Promise<ContentMark[] | undefined> {
  const key = runKey(ctx);
  const marks = pendingContentMarks.get(key);
  pendingContentMarks.delete(key);
  if (!marks || approved) return undefined;
  // Before the write: when either fails, the workflow fails and Medusa drops the event.
  await container.resolve(Modules.EVENT_BUS).emit({
    name: CONTENT_MARKS_CLEARED,
    data: { ...contentMarksEntry(marks), actor: currentAuditActor() },
    metadata: { eventGroupId: ctx.eventGroupId },
  });
  await container
    .resolve(Modules.PRODUCT)
    .updateProducts({ id: marks.map((m) => m.id) }, { metadata: { content_status: "" } });
  return marks;
}

/** Puts the marks back when the workflow fails after the hook, and takes back the log entry. */
export async function restoreContentMarks(
  container: MedusaContainer,
  marks: ContentMark[],
  ctx: HookRun,
) {
  if (ctx.eventGroupId) {
    await container
      .resolve(Modules.EVENT_BUS)
      .clearGroupedEvents(ctx.eventGroupId, { eventNames: [CONTENT_MARKS_CLEARED] });
  }
  for (const mark of new Set(marks.map((m) => m.mark))) {
    await container
      .resolve(Modules.PRODUCT)
      .updateProducts(
        { id: marks.filter((m) => m.mark === mark).map((m) => m.id) },
        { metadata: { content_status: mark } },
      );
  }
}

// 2. Product creates: a published product reuses an old path and removes that redirect.
//    A draft has no page yet, so the redirect stays until the product is published.
//    Medusa allows one handler per hook, so the shop's shipping profile is set here too: every
//    way to create a product (admin form, API, batch, CSV, our import) runs this workflow, and
//    an error here creates nothing. So is the brand sent as `additional_data.brand_id` (issue
//    2318: the new admin creates a product with its brand in one request).
createProductsWorkflow.hooks.productsCreated(
  async ({ products, additional_data }, ctx) => {
    const { container } = ctx;
    // Part of a batch or an import when another workflow runs this one.
    const named = !!(ctx as { parentStepIdempotencyKey?: string }).parentStepIdempotencyKey;
    const brands = await newProductBrandLinks(container, products, additional_data);
    const profiles = await shippingProfilesToAdd(container, products, named);
    const livePaths = products
      .filter((p) => p.status === "published")
      .map((p) => (p.handle ? normalizeRedirectPath(`/${p.handle}`) : null))
      .filter((p): p is string => Boolean(p));
    const redirects = livePaths.length
      ? await syncSlugRedirects(container, { moves: [], livePaths, actor: currentAuditActor() })
      : undefined;
    // Last: a step that fails has no undo of its own.
    const links = [...profiles, ...brands];
    if (links.length) {
      await container.resolve(ContainerRegistrationKeys.LINK).create(links);
    }
    return new StepResponse(undefined, { redirects, links });
  },
  async (undo, { container }) => {
    await undoSlugRedirects(container, undo?.redirects);
    if (undo?.links?.length) {
      await container.resolve(ContainerRegistrationKeys.LINK).dismiss(undo.links);
    }
  },
);

/**
 * The brand links of new products: `additional_data.brand_id` (POST /admin/products, validated in
 * middlewares.ts). Writes nothing; an unknown brand is refused before anything is written.
 */
async function newProductBrandLinks(
  container: MedusaContainer,
  products: { id: string }[],
  additional: unknown,
) {
  const brandId = (additional as { brand_id?: unknown } | undefined)?.brand_id;
  if (typeof brandId !== "string" || !brandId || !products.length) return [];
  const [brand] = await container
    .resolve<BrandModuleService>(BRAND_MODULE)
    .listBrands({ id: brandId }, { select: ["id"] });
  if (!brand) throw new MedusaError(MedusaError.Types.INVALID_DATA, "Unknown brand_id");
  return products.map(({ id: product_id }) => ({
    [Modules.PRODUCT]: { product_id },
    [BRAND_MODULE]: { brand_id: brandId },
  }));
}

// 3. Capture the category tree before `updateProductCategoriesStep` changes the path or visibility.
const updateCategoriesHandler = requireStepHandler(
  updateProductCategoriesWorkflowId,
  updateProductCategoriesStepId,
);
if (!(updateCategoriesHandler as Record<symbol, boolean>)[WRAPPED]) {
  (updateCategoriesHandler as Record<symbol, boolean>)[WRAPPED] = true;
  const origInvoke = updateCategoriesHandler.invoke;
  updateCategoriesHandler.invoke = async (args: StepArgs) => {
    const update = stepInput(args.payload)?.update;
    const touches =
      !!update &&
      typeof update === "object" &&
      ("handle" in update ||
        "parent_category_id" in update ||
        "is_active" in update ||
        "is_internal" in update);
    const key = runKey(args);
    if (touches && key) {
      const productService = args.container.resolve(Modules.PRODUCT);
      const snapshot = (await productService.listProductCategories(
        {},
        { select: [...CATEGORY_SELECT], take: null },
      )) as CategoryHandleRow[];
      pendingCategoryTrees.set(key, snapshot);
    }
    try {
      return await origInvoke(args);
    } catch (err) {
      if (key) pendingCategoryTrees.delete(key);
      throw err;
    }
  };
  if (updateCategoriesHandler.compensate) {
    const origCompensate = updateCategoriesHandler.compensate;
    updateCategoriesHandler.compensate = async (args: StepArgs) => {
      pendingCategoryTrees.delete(runKey(args));
      return origCompensate(args);
    };
  }
}

updateProductCategoriesWorkflow.hooks.categoriesUpdated(
  async (_input, ctx) => {
    const key = runKey(ctx as { runId?: string; transactionId?: string });
    const beforeCats = pendingCategoryTrees.get(key);
    pendingCategoryTrees.delete(key);
    if (!beforeCats) return new StepResponse(undefined);

    const productService = ctx.container.resolve(Modules.PRODUCT);
    const afterCats = (await productService.listProductCategories(
      {},
      { select: [...CATEGORY_SELECT], take: null },
    )) as CategoryHandleRow[];
    // The landing pages follow their category (they are saved by id): `category` is its
    // handle after the change.
    // `brand` here is the page's last segment: a brand handle, or an attribute slug such as 4mp.
    const filterPages = (await listFilterPageViews(ctx.container)).flatMap((p) =>
      p.category && p.slug ? [{ category: p.category.handle, brand: p.slug }] : [],
    );
    const existingRedirects = (await ctx.container
      .resolve<RedirectModuleService>(REDIRECT_MODULE)
      .listRedirects(
        // 301 rules only: a "gone" (410) rule has no target to carry along.
        { type: "301" },
        { select: ["id", "from_path", "to_path"], take: MAX_REDIRECTS + 1 },
      )) as RedirectRow[];

    const { moves, livePaths } = categoryRedirectMoves(
      beforeCats,
      afterCats,
      filterPages,
      existingRedirects,
    );
    if (!moves.length && !livePaths.length) return new StepResponse(undefined);

    const undo = await syncSlugRedirects(ctx.container, {
      moves,
      livePaths,
      actor: currentAuditActor(),
    });
    return new StepResponse(undefined, undo);
  },
  async (undo, { container }) => {
    await undoSlugRedirects(container, undo);
  },
);

// 4. Category creates: a public category (active, visible, public ancestors) reuses an old path
//    and removes that redirect. A hidden category does not. A new category has no brand landing
//    pages yet, so a redirect from an old landing page under that path stays.
createProductCategoriesWorkflow.hooks.categoriesCreated(
  async ({ categories }, { container }) => {
    if (!categories.length) return new StepResponse(undefined);
    const productService = container.resolve(Modules.PRODUCT);
    const allCats = (await productService.listProductCategories(
      {},
      { select: [...CATEGORY_SELECT], take: null },
    )) as CategoryHandleRow[];
    const byId = new Map(allCats.map((c) => [c.id, c]));
    const paths = categoryPublicPaths(allCats);

    const livePaths: string[] = [];
    for (const c of categories) {
      const row = byId.get(c.id);
      if (!row || !categoryIsPublic(row.id, byId)) continue;
      const p = paths.get(row.id);
      if (!p) continue;
      livePaths.push(p);
    }
    if (!livePaths.length) return new StepResponse(undefined);

    const undo = await syncSlugRedirects(container, {
      moves: [],
      livePaths,
      actor: currentAuditActor(),
    });
    return new StepResponse(undefined, undo);
  },
  async (undo, { container }) => {
    await undoSlugRedirects(container, undo);
  },
);
