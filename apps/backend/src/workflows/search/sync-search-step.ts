import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk";
import { syncSearchProducts } from "../../lib/search/sync";
import { revalidateProducts } from "../../lib/storefront-revalidate";

export type SyncSearchInput = {
  product_ids?: string[];
  variant_ids?: string[];
  brand_ids?: string[];
};

/**
 * Re-indexes the products a workflow changed (#161). For our own modules, whose writes emit no
 * product events: brand edits (`brand_ids`), attribute values (`product_ids`) and price info /
 * call for price (`variant_ids`). Put it last. Never fails the workflow: a search outage is
 * logged and `search:reindex` (nightly) repairs it.
 */
export const syncSearchStep = createStep(
  "sync-search-products",
  async (input: SyncSearchInput, { container }) => {
    try {
      const ids = [...(input.product_ids ?? [])];
      if (input.variant_ids?.length) {
        const variants = await container
          .resolve(Modules.PRODUCT)
          .listProductVariants({ id: input.variant_ids }, { select: ["product_id"] });
        ids.push(...variants.map((v) => v.product_id!).filter(Boolean));
      }
      if (input.brand_ids?.length) {
        const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "brand",
          fields: ["products.id"],
          filters: { id: input.brand_ids },
        });
        ids.push(
          ...(data as { products?: { id: string }[] }[]).flatMap((b) =>
            (b.products ?? []).map((p) => p.id),
          ),
        );
      }
      await syncSearchProducts(container, ids);
      await revalidateProducts(container, ids); // storefront pages too (#737)
    } catch (err) {
      container
        .resolve(ContainerRegistrationKeys.LOGGER)
        .warn(`[search] sync step failed: ${(err as Error).message}`);
    }
    return new StepResponse(undefined);
  },
);
