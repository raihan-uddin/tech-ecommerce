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
import { Modules } from "@medusajs/framework/utils";
import { StepResponse } from "@medusajs/framework/workflows-sdk";
import { currentAuditActor } from "../../lib/audit/actor";
import { loadFilterPages } from "../../lib/client";
import {
  categoryPublicPaths,
  categoryRedirectMoves,
  normalizeRedirectPath,
  type CategoryHandleRow,
  type RedirectPair,
  type RedirectRow,
} from "../../lib/redirects";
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
// - Category updates: snapshots the category tree before `update-product-categories` runs whenever
//   `handle` or `parent_category_id` is touched, then applies redirects for the category, every
//   moved child/descendant category, and curated brand landing pages inside `categoriesUpdated`.
// - Product and category creates: removes any existing redirect whose `from_path` is now live,
//   so a live page always wins.

type StepHandler = {
  invoke?: (args: StepArgs) => Promise<unknown>;
  compensate?: (args: StepArgs) => Promise<unknown>;
};

type StepArgs = {
  container: MedusaContainer;
  payload?: unknown;
  context?: { transactionId?: string };
  transaction?: { getFlow?: () => { runId?: string } };
};

type PendingProductDiff = { moves: RedirectPair[]; livePaths: string[] };

const WRAPPED = Symbol.for("technova.slugRedirects.wrapped");
const pendingProductDiffs = new Map<string, PendingProductDiff>();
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

function getStepHandler(workflowId: string, stepId: string): StepHandler | undefined {
  const wf = WorkflowManager.getWorkflow(workflowId) as
    { handlers_?: Map<string, StepHandler> } | undefined;
  return wf?.handlers_?.get(stepId);
}

// 1. Capture pre-update product handles from `updateProductsStep`'s compensation data.
const updateProductsHandler = getStepHandler(updateProductsWorkflowId, updateProductsStepId);
if (updateProductsHandler?.invoke && !(updateProductsHandler as Record<symbol, boolean>)[WRAPPED]) {
  (updateProductsHandler as Record<symbol, boolean>)[WRAPPED] = true;
  const origInvoke = updateProductsHandler.invoke;
  updateProductsHandler.invoke = async (args: StepArgs) => {
    const res = (await origInvoke(args)) as {
      output?: {
        output?: { id: string; handle?: string | null }[];
        compensateInput?: { prevProducts?: { id: string; handle?: string | null }[] };
      };
    };
    const prev = res?.output?.compensateInput?.prevProducts ?? [];
    const next = res?.output?.output ?? [];
    const prevById = new Map(
      prev
        .filter((p): p is { id: string; handle: string } => typeof p.handle === "string")
        .map((p) => [p.id, p.handle]),
    );
    const moves: RedirectPair[] = [];
    const livePaths: string[] = [];
    for (const p of next) {
      const oldHandle = prevById.get(p.id);
      if (!oldHandle || !p.handle || oldHandle === p.handle) continue;
      moves.push({ from_path: `/${oldHandle}`, to_path: `/${p.handle}` });
      livePaths.push(`/${p.handle}`);
    }
    const key = runKey(args);
    if (key && moves.length) pendingProductDiffs.set(key, { moves, livePaths });
    return res;
  };
  if (updateProductsHandler.compensate) {
    const origCompensate = updateProductsHandler.compensate;
    updateProductsHandler.compensate = async (args: StepArgs) => {
      pendingProductDiffs.delete(runKey(args));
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

// 2. Product creates: if a new product reuses an old redirected handle, remove that redirect.
createProductsWorkflow.hooks.productsCreated(
  async ({ products }, { container }) => {
    const livePaths = products
      .map((p) => (p.handle ? normalizeRedirectPath(`/${p.handle}`) : null))
      .filter((p): p is string => Boolean(p));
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

// 3. Capture pre-update category tree before `updateProductCategoriesStep` touches handle/parent.
const updateCategoriesHandler = getStepHandler(
  updateProductCategoriesWorkflowId,
  updateProductCategoriesStepId,
);
if (
  updateCategoriesHandler?.invoke &&
  !(updateCategoriesHandler as Record<symbol, boolean>)[WRAPPED]
) {
  (updateCategoriesHandler as Record<symbol, boolean>)[WRAPPED] = true;
  const origInvoke = updateCategoriesHandler.invoke;
  updateCategoriesHandler.invoke = async (args: StepArgs) => {
    const update = (args.payload as { update?: Record<string, unknown> } | undefined)?.update;
    const touchesPath = Boolean(update && ("handle" in update || "parent_category_id" in update));
    const key = runKey(args);
    if (touchesPath && key) {
      const productService = args.container.resolve(Modules.PRODUCT);
      const snapshot = (await productService.listProductCategories(
        {},
        { select: ["id", "handle", "parent_category_id"], take: null },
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
      { select: ["id", "handle", "parent_category_id"], take: null },
    )) as CategoryHandleRow[];
    const filterPages = await loadFilterPages();
    const existingRedirects = (await ctx.container
      .resolve<RedirectModuleService>(REDIRECT_MODULE)
      .listRedirects(
        {},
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

// 4. Category creates: if a new category (or its curated brand landing pages) reuses a previously
//    redirected path, remove those redirects so the live page wins.
createProductCategoriesWorkflow.hooks.categoriesCreated(
  async ({ categories }, { container }) => {
    if (!categories.length) return new StepResponse(undefined);
    const productService = container.resolve(Modules.PRODUCT);
    const allCats = (await productService.listProductCategories(
      {},
      { select: ["id", "handle", "parent_category_id"], take: null },
    )) as CategoryHandleRow[];
    const paths = categoryPublicPaths(allCats);
    const filterPages = await loadFilterPages();

    const livePaths: string[] = [];
    for (const c of categories) {
      const p = paths.get(c.id);
      if (!p) continue;
      livePaths.push(p);
      for (const fp of filterPages) {
        if (fp.category === c.handle) livePaths.push(`${p}/${fp.brand}`);
      }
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
