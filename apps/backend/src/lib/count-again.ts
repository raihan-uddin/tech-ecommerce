import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";

type Part = {
  variant_id: string;
  inventory_item_id: string;
  required_quantity: number;
  exists: boolean;
};
type Pg = { raw: <T>(sql: string, bindings: unknown[]) => Promise<{ rows: T[] }> };

const linkOf = (p: Part) => ({
  [Modules.PRODUCT]: { variant_id: p.variant_id },
  [Modules.INVENTORY]: { inventory_item_id: p.inventory_item_id },
});

/** Medusa takes true and the same as text. */
const on = (flag: unknown) => String(flag).toLowerCase() === "true";

/** The variants a request switches counting on for: the one in the path, or a batch's updates. */
function switchedOn(req: MedusaRequest): string[] {
  const body = (req.body ?? {}) as { manage_inventory?: unknown; update?: unknown };
  const updates = (Array.isArray(body.update) ? body.update : []) as ({
    id?: unknown;
    manage_inventory?: unknown;
  } | null)[];
  const ids = updates.filter((v) => on(v?.manage_inventory)).map((v) => v!.id);
  if (on(body.manage_inventory)) ids.push(req.params.variant_id);
  return [...new Set(ids.filter((id): id is string => typeof id === "string"))];
}

/**
 * `POST /admin/products/:id/variants/:variant_id` and `.../variants/batch` with
 * `manage_inventory: true` (issue 2317): gives a variant that was counted before its own stock
 * items back, with their numbers. It relinks only when counting was off.
 *
 * Switching counting off only unlinks the items. Medusa then makes a new item with the variant's
 * SKU when counting goes on again, which the old item with that SKU refuses: a 400 every time, and
 * a kit would lose its parts. So the links of the last unlinking are made again first (Medusa
 * leaves a variant that has items alone), and undone when the save then fails. A variant that
 * never had any is Medusa's to handle. The stock levels are not touched.
 *
 * An item that was given to another variant since is linked here too: both then sell from the
 * same stock, as with any item linked to two variants. Nothing is taken from the other one.
 */
export async function countAgainWithOwnItems(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  // `/variants/batch` also matches `/variants/:variant_id`: once per request (issue 2423).
  const locals = res.locals as { countAgainDone?: boolean };
  if (locals.countAgainDone) return next();
  locals.countAgainDone = true;
  const ids = switchedOn(req);
  if (!ids.length) return next();
  const pg = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const link = req.scope.resolve(ContainerRegistrationKeys.LINK);
  try {
    await refuseOrdersNotHeld(req.scope, ids);
    const kept = await relinkLastItems(req.scope, ids, req.params.id);
    const has = new Set(kept.map((p) => p.variant_id));
    if (kept.length) {
      beforeFailure(res, async () => {
        const { rows } = await pg.raw<{ id: string }>(
          "select id from product_variant where id = any(?) and manage_inventory = false",
          [[...has]],
        );
        const off = new Set(rows.map((v) => v.id));
        const undo = kept.filter((p) => off.has(p.variant_id)).map(linkOf);
        if (undo.length) await link.dismiss(undo);
      }).catch((err: unknown) =>
        req.scope
          .resolve(ContainerRegistrationKeys.LOGGER)
          .error(`count again: links not undone for ${[...has].join(", ")}: ${String(err)}`),
      );
    }
  } catch (err) {
    return next(err);
  }
  next();
}

type VariantWrite = { id?: unknown; manage_inventory?: unknown } | null;
type ProductWrite = { variants?: VariantWrite[] | null } | null;

/** The variants a write of `updateProductsStep` switches counting on for. */
export function variantsSwitchedOn(payload: unknown): string[] {
  const raw = (payload ?? {}) as { data?: unknown; products?: unknown; update?: unknown };
  const input = ("products" in raw || "update" in raw ? raw : (raw.data ?? {})) as {
    products?: ProductWrite[];
    update?: ProductWrite;
  };
  const variants = [
    ...(input.products ?? []).flatMap((p) => p?.variants ?? []),
    ...(input.update?.variants ?? []),
  ];
  const ids = variants.filter((v) => on(v?.manage_inventory)).map((v) => v!.id);
  return [...new Set(ids.filter((id): id is string => typeof id === "string"))];
}

/** At most this many order numbers are named in the refusal. */
const NAMED_ORDERS = 10;

/**
 * Switching counting on is refused while open orders of these variants were placed when their
 * stock was not counted (issue 2423): such orders hold no stock, so once counting is on they cannot
 * be packed and their units can be sold again. They are packed or cancelled first. Only variants
 * that are not counted now; nothing is written.
 */
export async function refuseOrdersNotHeld(container: MedusaContainer, ids: string[]) {
  if (!ids.length) return;
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const { rows } = await pg.raw<{ display_id: number }>(
    `select distinct o.display_id
       from order_line_item li
       join product_variant v on v.id = li.variant_id and v.deleted_at is null
                             and v.manage_inventory = false
       join order_item oi on oi.item_id = li.id and oi.deleted_at is null
       join "order" o on o.id = oi.order_id and o.version = oi.version
      where li.variant_id = any(?)
        and li.deleted_at is null
        and o.deleted_at is null
        and o.is_draft_order = false
        and o.status not in ('canceled', 'completed', 'archived', 'draft')
        and o.canceled_at is null
        and oi.quantity > oi.fulfilled_quantity + oi.written_off_quantity
        and not exists (select 1 from reservation_item r
                         where r.line_item_id = li.id and r.deleted_at is null)
      order by o.display_id`,
    [ids],
  );
  if (!rows.length) return;
  const named = rows.slice(0, NAMED_ORDERS).map((r) => `#${r.display_id}`);
  const more = rows.length - named.length;
  throw new MedusaError(
    MedusaError.Types.NOT_ALLOWED,
    `${rows.length === 1 ? "Order" : "Orders"} ${named.join(", ")}${more ? ` and ${more} more` : ""} ` +
      `${rows.length === 1 ? "was" : "were"} placed while the stock was not counted, so ` +
      `${rows.length === 1 ? "it holds" : "they hold"} no stock. Pack or cancel ` +
      `${rows.length === 1 ? "it" : "them"} first, then switch counting on.`,
  );
}

/**
 * Links again the stock items of the last unlinking, for those of `ids` that are not counted and
 * have no item now (one product's variants when `productId` is given). Refuses half a kit before
 * anything is written. Returns what it linked. Shared by the variant routes' middleware above and
 * by `/admin/products/batch` and the product import (workflows/hooks/count-again-products.ts,
 * issue 2427).
 */
export async function relinkLastItems(
  container: MedusaContainer,
  ids: string[],
  productId?: string,
): Promise<Part[]> {
  if (!ids.length) return [];
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const { rows: parts } = await pg.raw<Part>(
    `select l.variant_id, l.inventory_item_id, l.required_quantity, i.id is not null as "exists"
       from product_variant_inventory_item l
       join product_variant v on v.id = l.variant_id and (?::text is null or v.product_id = ?)
                             and v.deleted_at is null and v.manage_inventory = false
       left join inventory_item i on i.id = l.inventory_item_id and i.deleted_at is null
      where l.variant_id = any(?)
        and l.deleted_at = (select max(deleted_at) from product_variant_inventory_item
                             where variant_id = l.variant_id)
        and not exists (select 1 from product_variant_inventory_item
                         where variant_id = l.variant_id and deleted_at is null)`,
    [productId ?? null, productId ?? null, ids],
  );
  const kept = parts.filter((p) => p.exists);
  // All of a variant's items deleted: as never counted. Only some of them: half a kit.
  const has = new Set(kept.map((p) => p.variant_id));
  if (parts.some((p) => !p.exists && has.has(p.variant_id))) {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      "A part of this kit was deleted. Choose its parts again under Manage inventory items.",
    );
  }
  if (kept.length) {
    await container
      .resolve(ContainerRegistrationKeys.LINK)
      .create(
        kept.map((p) => ({ ...linkOf(p), data: { required_quantity: p.required_quantity } })),
      );
  }
  return kept;
}

/** Runs `undo` when the answer is an error, before it is sent; rejects when `undo` failed. */
const beforeFailure = (res: MedusaResponse, undo: () => Promise<void>) =>
  new Promise<void>((resolve, reject) => {
    const end = res.end.bind(res) as (...args: unknown[]) => MedusaResponse;
    res.end = ((...args: unknown[]) => {
      res.end = end as typeof res.end;
      if (res.statusCode < 400) {
        resolve();
        return end(...args);
      }
      void undo()
        .then(resolve, reject)
        .finally(() => end(...args));
      return res;
    }) as typeof res.end;
  });
