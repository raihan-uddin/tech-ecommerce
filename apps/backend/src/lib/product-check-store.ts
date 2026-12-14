import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { PRODUCT_CHECK_MODULE } from "../modules/product-check";
import type ProductCheckModuleService from "../modules/product-check/service";
import {
  findDuplicateGroups,
  twinsOf,
  type CheckReason,
  type DuplicateProduct,
  type FlagInput,
} from "./product-checks";

/** A check as the admin shows it. */
export type CheckView = {
  product_id: string;
  reasons: CheckReason[];
  note: string | null;
  status: "open" | "checked";
  flagged_by: string | null;
  flagged_at: string | null;
  checked_by: string | null;
  checked_at: string | null;
};

export type Twin = { id: string; title: string; handle: string };

const service = (c: MedusaContainer) => c.resolve<ProductCheckModuleService>(PRODUCT_CHECK_MODULE);

type Stored = {
  product_id: string;
  reasons: unknown;
  note?: string | null;
  status: string;
  flagged_by?: string | null;
  flagged_at?: Date | string | null;
  checked_by?: string | null;
  checked_at?: Date | string | null;
};

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);

export function checkView(r: Stored): CheckView {
  return {
    product_id: r.product_id,
    reasons: (Array.isArray(r.reasons) ? r.reasons : []) as CheckReason[],
    note: r.note ?? null,
    status: r.status === "checked" ? "checked" : "open",
    flagged_by: r.flagged_by ?? null,
    flagged_at: iso(r.flagged_at),
    checked_by: r.checked_by ?? null,
    checked_at: iso(r.checked_at),
  };
}

/** Every check of the given status (default open), newest flag first. */
export async function listChecks(
  container: MedusaContainer,
  status: "open" | "checked" = "open",
): Promise<CheckView[]> {
  const rows = (await service(container).listProductChecks({ status }, { take: null })) as Stored[];
  return rows.map(checkView).sort((a, b) => (b.flagged_at ?? "").localeCompare(a.flagged_at ?? ""));
}

export async function getCheck(
  container: MedusaContainer,
  productId: string,
): Promise<CheckView | null> {
  const [row] = (await service(container).listProductChecks(
    { product_id: productId },
    { take: 1 },
  )) as Stored[];
  return row ? checkView(row) : null;
}

/** Possible duplicates: product id → its twins (id, title, handle). Computed on each call. */
export async function loadTwins(container: MedusaContainer): Promise<Map<string, Twin[]>> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product",
    fields: ["id", "title", "handle", "metadata", "variants.sku"],
  });
  const products = data as (DuplicateProduct & { id: string })[];
  const byId = new Map(products.map((p) => [p.id, p]));
  const out = new Map<string, Twin[]>();
  for (const [id, others] of twinsOf(findDuplicateGroups(products))) {
    out.set(
      id,
      others.map((o) => ({ id: o, title: byId.get(o)!.title, handle: byId.get(o)!.handle })),
    );
  }
  return out;
}

async function requireProduct(container: MedusaContainer, productId: string) {
  const { data } = await container
    .resolve(ContainerRegistrationKeys.QUERY)
    .graph({ entity: "product", fields: ["id", "status"], filters: { id: productId } });
  const product = data[0] as { id: string; status: string } | undefined;
  if (!product) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Product not found.");
  return product;
}

type Row = Stored & { id: string };

/** What a compensation needs to put a check row back as it was. */
export type CheckUndo = { id: string; created: boolean; previous: Row | null };

/** The writable columns of a stored row (model.json() is typed as an object; ours is an array). */
const columns = (r: Row) => ({
  reasons: r.reasons as Record<string, unknown>,
  note: r.note ?? null,
  status: r.status,
  flagged_by: r.flagged_by ?? null,
  flagged_at: r.flagged_at ? new Date(r.flagged_at) : new Date(),
  checked_by: r.checked_by ?? null,
  checked_at: r.checked_at ? new Date(r.checked_at) : null,
});

async function rowOf(svc: ProductCheckModuleService, productId: string): Promise<Row | null> {
  const [row] = (await svc.listProductChecks({ product_id: productId }, { take: 1 })) as Row[];
  return row ?? null;
}

/** Saves or reopens the check of a product. Returns the view and what undo needs. */
export async function applyFlag(
  container: MedusaContainer,
  productId: string,
  input: Pick<FlagInput, "reasons" | "note">,
  userId: string | null,
): Promise<{ before: CheckView | null; after: CheckView; undo: CheckUndo }> {
  await requireProduct(container, productId);
  const svc = service(container);
  const previous = await rowOf(svc, productId);
  const fields = {
    // The column holds the array of codes.
    reasons: input.reasons as unknown as Record<string, unknown>,
    note: input.note || null,
    status: "open",
    flagged_by: userId,
    flagged_at: new Date(),
    checked_by: null,
    checked_at: null,
  };
  const saved = (
    previous
      ? await svc.updateProductChecks({ id: previous.id, ...fields })
      : await svc.createProductChecks({ product_id: productId, ...fields })
  ) as Row;
  return {
    before: previous ? checkView(previous) : null,
    after: checkView(saved),
    undo: { id: saved.id, created: !previous, previous },
  };
}

/** Marks the open check as checked. 404 when there is none. */
export async function applyResolve(
  container: MedusaContainer,
  productId: string,
  userId: string | null,
): Promise<{ before: CheckView; after: CheckView; undo: CheckUndo }> {
  const svc = service(container);
  const previous = await rowOf(svc, productId);
  if (!previous || previous.status !== "open") {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, "This product has no open check.");
  }
  const saved = (await svc.updateProductChecks({
    id: previous.id,
    status: "checked",
    checked_by: userId,
    checked_at: new Date(),
  })) as Row;
  return {
    before: checkView(previous),
    after: checkView(saved),
    undo: { id: previous.id, created: false, previous },
  };
}

/** Compensation: delete a row the step created, or put the previous values back. */
export async function undoCheck(container: MedusaContainer, undo: CheckUndo): Promise<void> {
  const svc = service(container);
  if (undo.created || !undo.previous) await svc.deleteProductChecks([undo.id]);
  else await svc.updateProductChecks({ id: undo.id, ...columns(undo.previous) });
}
