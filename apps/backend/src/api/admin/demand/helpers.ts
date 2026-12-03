import type { MedusaRequest } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { can, staffAccess } from "../../../lib/rbac/guard";

// Shared by the Demand board list routes (#322).

/**
 * Fields shown only to roles with `customers.view` (#685 review B1): contact details, and the
 * customer's free-text note, which can hold them too. The staff note stays visible.
 */
export const CONTACT_FIELDS = ["name", "phone", "email", "note"] as const;

/** Whether this staff member may see customer contact details. */
export const seesContacts = (req: MedusaRequest) => can(staffAccess(req), "customers.view");

/** The row without name, phone, email and the customer's note. */
export function withoutContacts<T extends object>(row: T): T {
  const copy = { ...row } as Record<string, unknown>;
  for (const f of CONTACT_FIELDS) delete copy[f];
  return copy as T;
}

/**
 * `status` is one status or a comma list (`fulfilled,closed` → any of them, #681 "Done").
 */
export function listParams<S extends readonly [string, ...string[]]>(query: unknown, statuses: S) {
  const parsed = z
    .object({
      status: z
        .string()
        .transform((s) => [...new Set(s.split(",").map((x) => x.trim()))])
        .pipe(z.array(z.enum(statuses)).min(1))
        .optional(),
      q: z.string().trim().max(200).optional(),
      limit: z.coerce.number().int().min(1).max(100).default(20),
      offset: z.coerce.number().int().min(0).default(0),
    })
    .safeParse(query);
  if (!parsed.success) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
    );
  }
  return parsed.data;
}

/** `%q%` for $ilike, with LIKE wildcards in `q` taken literally. */
export const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Ids of products whose title, handle or SKU match `q` (Medusa's product search). */
export async function productIdsMatching(container: MedusaContainer, q: string) {
  const products = await container
    .resolve(Modules.PRODUCT)
    .listProducts({ q }, { select: ["id"], take: 500 });
  return products.map((p) => p.id);
}

type Row = { variant_id: string | null; product_id: string | null };

/** Adds `product_title` and `sku` from the catalogue to each row. */
export async function withProductInfo<T extends Row>(container: MedusaContainer, rows: T[]) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const variantIds = [...new Set(rows.flatMap((r) => (r.variant_id ? [r.variant_id] : [])))];
  const productIds = [...new Set(rows.flatMap((r) => (r.product_id ? [r.product_id] : [])))];
  const [variants, products] = await Promise.all([
    variantIds.length
      ? query.graph({
          entity: "product_variant",
          fields: ["id", "sku"],
          filters: { id: variantIds },
        })
      : { data: [] },
    productIds.length
      ? query.graph({ entity: "product", fields: ["id", "title"], filters: { id: productIds } })
      : { data: [] },
  ]);
  const sku = new Map(
    (variants.data as { id: string; sku: string | null }[]).map((v) => [v.id, v.sku]),
  );
  const title = new Map(
    (products.data as { id: string; title: string }[]).map((p) => [p.id, p.title]),
  );
  return rows.map((r) => ({
    ...r,
    product_title: (r.product_id && title.get(r.product_id)) || null,
    sku: (r.variant_id && sku.get(r.variant_id)) || null,
  }));
}
