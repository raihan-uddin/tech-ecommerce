import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";

// Shared by the review and question moderation lists (issue 903).

/** Adds `product_title` and `product_handle` from the catalogue to each row. */
export async function withProduct<T extends { product_id: string }>(
  container: MedusaContainer,
  rows: T[],
) {
  const ids = [...new Set(rows.map((r) => r.product_id))];
  const { data } = ids.length
    ? await container.resolve(ContainerRegistrationKeys.QUERY).graph({
        entity: "product",
        fields: ["id", "title", "handle"],
        filters: { id: ids },
      })
    : { data: [] };
  const byId = new Map(
    (data as { id: string; title: string; handle: string }[]).map((p) => [p.id, p]),
  );
  return rows.map((r) => ({
    ...r,
    product_title: byId.get(r.product_id)?.title ?? null,
    product_handle: byId.get(r.product_id)?.handle ?? null,
  }));
}
