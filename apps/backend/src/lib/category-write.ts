import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { categoryTree, INSIDE_ITSELF_MESSAGE, isInside } from "./category-move";
import { answerVersion, expectedOf, hash, refuse, versionOnRead } from "./record-version";
import { withLocks } from "./stock-lock";
import { untilAnswered } from "./stock-lock-middleware";
import { categoryPublicPaths } from "./redirects";
import { revalidateStorefront } from "./settings/revalidate";
import { revalidateCategory } from "./storefront-revalidate";

// Two people at the category screen (issue 391), on the rules of lib/record-version.ts: reading a
// category also answers its `version`, and a write that sends it back as `expected_version` is
// refused (409 `category_changed`, nothing written) when somebody changed the category since. Where
// the category sits (parent and order) is not part of it: `POST /admin/categories/:id/move`
// compares that itself, so moving a category does not refuse a colleague's text.

/** One lock for the whole tree: a move renumbers the siblings as well. */
const LOCK = "product-categories";
export const CATEGORY_BUSY_MESSAGE =
  "Another save of the categories is still running. Try again in a moment.";
export const CATEGORY_CHANGED_MESSAGE =
  "This category changed while you were editing. Load it again, check and save again.";

/** The lock could not be taken in time: nothing was written (409, as StockBusyError). */
class CategoriesBusyError extends Error {
  readonly status = 409;
  readonly statusCode = 409;
  readonly expose = true;
}

/** Runs `fn` while no other save of a category runs. */
export const withCategoryLock = <T>(container: MedusaContainer, fn: () => Promise<T>): Promise<T> =>
  withLocks(container, [LOCK], fn, () => new CategoriesBusyError(CATEGORY_BUSY_MESSAGE));

/** What staff edit on a category, without its place in the tree. Null: no such category. */
export async function categoryVersion(
  container: MedusaContainer,
  id: string,
): Promise<string | null> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_category",
    fields: ["name", "handle", "description", "is_active", "is_internal", "metadata"],
    filters: { id },
  });
  const c = data[0];
  if (!c) return null;
  return hash([
    c.name,
    c.handle,
    c.description ?? "",
    c.is_active,
    c.is_internal,
    c.metadata ?? {},
  ]);
}

export const categoryVersionOnRead = versionOnRead(categoryVersion, () => true);

/**
 * Every write of a category runs alone: Medusa's create, update and delete, and the page text
 * (which reads the metadata, then writes it whole). With `expected_version` it is compared first.
 */
export async function categoryWrite(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  let entered = false;
  try {
    await withCategoryLock(req.scope, async () => {
      const id = req.params.id;
      const expected = expectedOf(res);
      if (id && expected !== undefined) {
        const now = await categoryVersion(req.scope, id);
        // No such category: the route answers that.
        if (now !== null && now !== expected) {
          return refuse(res, "category_changed", CATEGORY_CHANGED_MESSAGE);
        }
        answerVersion(res, () => categoryVersion(req.scope, id));
      }
      // Medusa takes any parent: one from its own sub-categories would make a loop.
      const parent = (req.body as { parent_category_id?: unknown } | null)?.parent_category_id;
      if (id && typeof parent === "string" && isInside(await categoryTree(req.scope), id, parent)) {
        throw new MedusaError(MedusaError.Types.INVALID_DATA, INSIDE_ITSELF_MESSAGE);
      }
      entered = true;
      return untilAnswered(res, next);
    });
  } catch (err) {
    if (!entered) next(err);
  }
}

/** Medusa's own category create, update and delete: the shop follows at once. */
export async function refreshShopAfterCategory(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const json = res.json.bind(res);
  if (req.method === "DELETE") {
    const id = req.params.id!;
    // Its address, while it is still there. Not read: the menus and lists are still refreshed.
    const tree = await categoryTree(req.scope).catch(() => []);
    const handle = tree.find((c) => c.id === id)?.handle;
    const path = categoryPublicPaths(tree).get(id);
    res.json = ((body: unknown) => {
      if (res.statusCode < 400) {
        void revalidateStorefront(
          {
            tags: ["listing", ...(handle ? [`category:${handle}`] : [])],
            paths: path ? [path] : [],
          },
          req.scope.resolve(ContainerRegistrationKeys.LOGGER),
        );
      }
      return json(body);
    }) as typeof res.json;
    return next();
  }
  res.json = ((body: { product_category?: { id: string; handle: string } }) => {
    const category = body?.product_category;
    if (res.statusCode < 400 && category?.handle) {
      void revalidateCategory(req.scope, category, ["listing"]);
    }
    return json(body);
  }) as typeof res.json;
  next();
}
