import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import {
  ContainerRegistrationKeys,
  kebabCase,
  MedusaError,
  toHandle,
} from "@medusajs/framework/utils";
import { isShopPage } from "./shop-addresses";

/** What one part of a page address can hold: letters of any script, digits, "-" and "_". */
const HANDLE = /^[\p{L}\p{M}\p{N}_-]+$/u;

export const BAD_HANDLE =
  "Use only letters, digits and dashes in the handle, for example ip-cameras. / " +
  "হ্যান্ডেলে শুধু অক্ষর, সংখ্যা ও ড্যাশ ব্যবহার করুন, যেমন ip-cameras।";

export const SHOP_PAGE_HANDLE =
  "This address is a page of the shop itself. Choose another handle. / " +
  "এই ঠিকানাটি দোকানের নিজের একটি পেজের। অন্য হ্যান্ডেল দিন।";
export const PRODUCT_HANDLE =
  "A product already has this address. Choose another handle. / " +
  "এই ঠিকানাটি আগে থেকেই একটি পণ্যের। অন্য হ্যান্ডেল দিন।";

export const CATEGORY_HANDLE =
  "A category already has this address. Choose another handle. / " +
  "এই ঠিকানাটি আগে থেকেই একটি ক্যাটাগরির। অন্য হ্যান্ডেল দিন।";

const one = async (
  container: MedusaContainer,
  entity: string,
  fields: string[],
  filters: object,
): Promise<Record<string, unknown> | undefined> =>
  (
    await container
      .resolve(ContainerRegistrationKeys.QUERY)
      .graph({ entity, fields, filters, pagination: { take: 1 } } as never)
  ).data[0];

/** Why a main category cannot be at `/{handle}`, or null. */
export async function refusedAddress(
  container: MedusaContainer,
  handle: string,
): Promise<string | null> {
  if (isShopPage(handle)) return SHOP_PAGE_HANDLE;
  return (await one(container, "product", ["id"], { handle })) ? PRODUCT_HANDLE : null;
}

/**
 * A category's handle is its page address. Core keeps whatever is typed, and without a handle it
 * makes one from the name that keeps every sign ("NVR / DVR"): such a page cannot be opened. A
 * typed handle is refused with the reason; one made from the name leaves those signs out. The admin
 * form always sends the handle, so a category that already has such a handle keeps it: its other
 * fields can still be edited. The same for a main category at an address the shop itself or a
 * product has (`refusedAddress`).
 */
export async function categoryHandleGuard(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const bodies = [req.body, req.validatedBody] as (
    { name?: unknown; handle?: unknown; parent_category_id?: unknown } | undefined
  )[];
  const body = bodies[0] ?? {};
  const { id } = req.params;
  const typed = typeof body.handle === "string" && body.handle ? body.handle : null;
  const refuse = (why: string) => next(new MedusaError(MedusaError.Types.INVALID_DATA, why));
  try {
    const moves = "parent_category_id" in body;
    const saved =
      id && (typed || moves)
        ? await one(req.scope, "product_category", ["handle", "parent_category_id"], { id })
        : undefined;
    let handle = typed ?? saved?.handle;
    if (typed && typed !== saved?.handle && !HANDLE.test(typed)) return refuse(BAD_HANDLE);
    if (!id && !typed && typeof body.name === "string") {
      handle = kebabCase(body.name)
        .split(/[^\p{L}\p{M}\p{N}_]+/u)
        .filter(Boolean)
        .join("-");
      if (!handle) return refuse(BAD_HANDLE);
      for (const b of bodies) if (b) b.handle = handle;
    }
    const parent = (moves ? body.parent_category_id : saved?.parent_category_id) || null;
    const there = saved && !saved.parent_category_id && saved.handle === handle;
    if (typeof handle === "string" && !parent && !there) {
      const why = await refusedAddress(req.scope, handle);
      if (why) return refuse(why);
    }
  } catch (err) {
    return next(err);
  }
  next();
}

type Wanted = { id?: string; handle: string };

/**
 * The products that cannot have the address they ask for, as the shop itself (`page`) or a main
 * category has it. One that has the address already keeps it. However many: two lookups at most.
 */
export async function refusedProducts<T extends Wanted>(
  container: MedusaContainer,
  products: T[],
): Promise<{ product: T; by: "page" | "category" }[]> {
  if (!products.length) return [];
  const find = async (entity: string, fields: string[], filters: object) =>
    (await container.resolve(ContainerRegistrationKeys.QUERY).graph({ entity, fields, filters }))
      .data as { id: string; handle: string }[];
  const handles = [...new Set(products.map((p) => p.handle))];
  const categories = new Set(
    (
      await find("product_category", ["id", "handle"], {
        handle: handles,
        parent_category_id: null,
      })
    ).map((c) => c.handle),
  );
  const refused = products.flatMap((product): { product: T; by: "page" | "category" }[] => {
    if (isShopPage(product.handle)) return [{ product, by: "page" }];
    return categories.has(product.handle) ? [{ product, by: "category" }] : [];
  });
  const ids = refused.flatMap(({ product }) => product.id ?? []);
  const saved = new Map(
    ids.length
      ? (await find("product", ["id", "handle"], { id: ids })).map((p) => [p.id, p.handle])
      : [],
  );
  return refused.filter(({ product }) => saved.get(product.id ?? "") !== product.handle);
}

/** POST /admin/products, /:id and /batch: the addresses `refusedProducts` names are refused. */
export async function productHandleGuard(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const list = (value: unknown) => (Array.isArray(value) ? value : []) as unknown[];
  const batch = req.path.endsWith("/batch");
  const wanted = (batch ? [...list(body.create), ...list(body.update)] : [body]).flatMap(
    (value): Wanted[] => {
      const p = (value ?? {}) as { id?: unknown; handle?: unknown; title?: unknown };
      const id = batch ? p.id : req.params.id;
      // A new product without a handle gets one from its title.
      const handle = p.handle || (id || typeof p.title !== "string" ? null : toHandle(p.title));
      return typeof handle === "string" && handle
        ? [{ handle, ...(typeof id === "string" && { id }) }]
        : [];
    },
  );
  try {
    const refused = await refusedProducts(req.scope, wanted);
    if (!refused.length) return next();
    const [{ by }] = refused as [(typeof refused)[number]];
    const why = by === "page" ? SHOP_PAGE_HANDLE : CATEGORY_HANDLE;
    const named = refused.slice(0, 10).map(({ product }) => `/${product.handle}`);
    next(
      new MedusaError(MedusaError.Types.INVALID_DATA, batch ? `${named.join(", ")}: ${why}` : why),
    );
  } catch (err) {
    next(err);
  }
}
