import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";

export type Place = {
  id: string;
  name: string;
  handle: string;
  parent_category_id: string | null;
  rank: number | null;
};

/** Every category, as it is now. */
export async function categoryTree(container: MedusaContainer): Promise<Place[]> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_category",
    fields: ["id", "name", "handle", "parent_category_id", "rank"],
    pagination: { take: null as never },
  });
  return data as Place[];
}

/** Whether `parent` is the category itself or below it. */
export function isInside(tree: readonly Place[], id: string, parent: string | null): boolean {
  const byId = new Map(tree.map((c) => [c.id, c]));
  const seen = new Set<string>();
  for (let at = parent; at && !seen.has(at); at = byId.get(at)?.parent_category_id ?? null) {
    if (at === id) return true;
    seen.add(at);
  }
  return false;
}

/** The categories under one parent (null: the top level), in the order staff see. */
export function placesUnder(tree: readonly Place[], parent: string | null) {
  const places = tree
    .filter((c) => (c.parent_category_id ?? null) === parent)
    .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0) || (a.id < b.id ? -1 : 1));
  return { places, siblings: places.map((c) => c.id) };
}

export const INSIDE_ITSELF_MESSAGE =
  "A category cannot be placed under itself or one of its own sub-categories. / " +
  "কোনো ক্যাটাগরিকে তার নিজের বা নিজের কোনো সাব-ক্যাটাগরির নিচে রাখা যায় না।";

type Move = {
  parent_category_id: string | null;
  position?: number;
  expected: { parent_category_id: string | null; siblings: string[] };
};

export type NewPlace =
  | { kind: "missing" | "inside_itself" | "changed" }
  | {
      kind: "ok";
      handle: string;
      /** What Medusa's category update is asked for; null when it already sits there. */
      update: { parent_category_id?: string | null; rank: number } | null;
    };

/** Issue 391: where a category goes, or why not. `tree` is every category as it is now. */
export function inNewPlace(tree: readonly Place[], id: string, move: Move): NewPlace {
  const byId = new Map(tree.map((c) => [c.id, c]));
  const category = byId.get(id);
  const parent = move.parent_category_id;
  if (!category) return { kind: "missing" };
  const from = category.parent_category_id ?? null;
  const { siblings } = placesUnder(tree, parent);
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => v === b[i]);
  // Also when the new parent was deleted meanwhile.
  if (
    from !== move.expected.parent_category_id ||
    (parent !== null && !byId.has(parent)) ||
    !same(siblings, move.expected.siblings)
  ) {
    return { kind: "changed" };
  }
  if (isInside(tree, id, parent)) return { kind: "inside_itself" };
  const last = siblings.length - (from === parent ? 1 : 0);
  const rank = Math.min(move.position ?? last, last);
  if (from === parent) {
    return {
      kind: "ok",
      handle: category.handle,
      update: siblings.indexOf(id) === rank ? null : { rank },
    };
  }
  return { kind: "ok", handle: category.handle, update: { parent_category_id: parent, rank } };
}

type Pg = { raw: (sql: string, bindings: readonly unknown[]) => Promise<unknown> };

/** The ranks that differ from the order staff see: [id, place]. */
export const ranksToSet = (tree: readonly Place[], parents: (string | null)[]) =>
  [...new Set(parents)].flatMap((parent) =>
    placesUnder(tree, parent).places.flatMap((c, i): [string, number][] =>
      c.rank === i ? [] : [[c.id, i]],
    ),
  );

/**
 * Medusa moves a category by its rank, right only while the ranks are 0, 1, 2 …: an import or an
 * older save can leave equal ones or gaps. Writes them in the order staff see. Call it in the lock.
 */
export async function straightenRanks(
  container: MedusaContainer,
  tree: readonly Place[],
  parents: (string | null)[],
) {
  const ranks = ranksToSet(tree, parents);
  if (!ranks.length) return;
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  await pg.raw(
    `update product_category as c set rank = v.rank
     from (values ${ranks.map(() => "(?::text, ?::int)").join(", ")}) as v (id, rank)
     where c.id = v.id`,
    ranks.flat(),
  );
}
