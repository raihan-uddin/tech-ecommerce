import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { updateProductsWorkflow } from "@medusajs/medusa/core-flows";
import { PRODUCT_CHECK_MODULE } from "../modules/product-check";
import type ProductCheckModuleService from "../modules/product-check/service";
import { recordAudit, type AuditActor } from "./audit/record";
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

/**
 * Flags a product for a check (or reopens its row). `draft: true` also sets it to draft through
 * the core update workflow, so the search index and the storefront cache follow.
 * Audited as `product.check.flag`.
 */
export async function flagProduct(
  container: MedusaContainer,
  productId: string,
  input: FlagInput,
  actor: AuditActor,
): Promise<CheckView> {
  const product = await requireProduct(container, productId);
  const svc = service(container);
  const before = await getCheck(container, productId);
  const fields = {
    // model.json() is typed as an object; the column holds the array of codes.
    reasons: input.reasons as unknown as Record<string, unknown>,
    note: input.note || null,
    status: "open",
    flagged_by: actor.user_id,
    flagged_at: new Date(),
    checked_by: null,
    checked_at: null,
  };
  const [existing] = (await svc.listProductChecks({ product_id: productId }, { take: 1 })) as {
    id: string;
  }[];
  const saved = (
    existing
      ? await svc.updateProductChecks({ id: existing.id, ...fields })
      : await svc.createProductChecks({ product_id: productId, ...fields })
  ) as Stored;
  const drafted = input.draft === true && product.status !== "draft";
  if (drafted) {
    await updateProductsWorkflow(container).run({
      input: { selector: { id: productId }, update: { status: "draft" } },
    });
  }
  const after = checkView(saved);
  await recordAudit(container, {
    actor,
    action: "product.check.flag",
    entity_type: "product",
    entity_id: productId,
    before,
    after: { ...after, set_to_draft: drafted },
  });
  return after;
}

/** Marks an open check as checked. Audited as `product.check.resolve`. */
export async function resolveCheck(
  container: MedusaContainer,
  productId: string,
  actor: AuditActor,
): Promise<CheckView> {
  const svc = service(container);
  const [existing] = (await svc.listProductChecks(
    { product_id: productId },
    { take: 1 },
  )) as (Stored & {
    id: string;
  })[];
  if (!existing || existing.status !== "open") {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, "This product has no open check.");
  }
  const saved = (await svc.updateProductChecks({
    id: existing.id,
    status: "checked",
    checked_by: actor.user_id,
    checked_at: new Date(),
  })) as Stored;
  const after = checkView(saved);
  await recordAudit(container, {
    actor,
    action: "product.check.resolve",
    entity_type: "product",
    entity_id: productId,
    before: checkView(existing),
    after,
  });
  return after;
}
