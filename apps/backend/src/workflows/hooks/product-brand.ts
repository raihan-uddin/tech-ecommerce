import { updateProductsWorkflow } from "@medusajs/medusa/core-flows";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import { StepResponse } from "@medusajs/framework/workflows-sdk";
import productBrandLink from "../../links/product-brand";
import { BRAND_MODULE } from "../../modules/brand";
import type BrandModuleService from "../../modules/brand/service";

/**
 * Product → brand (#299): `POST /admin/products/:id {additional_data: {brand_id}}` sets the
 * product's one brand; `brand_id: null` removes it; no `brand_id` leaves it alone. The core route
 * is `catalogue.edit` for any non-content field and audited by the core-write middleware.
 */
updateProductsWorkflow.hooks.productsUpdated(
  async ({ products, additional_data }, { container }) => {
    const data = (additional_data ?? {}) as { brand_id?: string | null };
    if (!("brand_id" in data) || data.brand_id === undefined) return new StepResponse(undefined);
    const brandId = data.brand_id;
    if (brandId) {
      const [brand] = await container
        .resolve<BrandModuleService>(BRAND_MODULE)
        .listBrands({ id: brandId }, { select: ["id"] });
      if (!brand) throw new MedusaError(MedusaError.Types.INVALID_DATA, "Unknown brand_id");
    }
    const productIds = products.map((p) => p.id);
    const { data: current } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: productBrandLink.entryPoint,
      fields: ["product_id", "brand_id"],
      filters: { product_id: productIds },
    });
    const previous = current as { product_id: string; brand_id: string }[];

    const link = container.resolve(ContainerRegistrationKeys.LINK);
    if (previous.length) {
      await link.dismiss(
        previous.map((l) => ({
          [Modules.PRODUCT]: { product_id: l.product_id },
          [BRAND_MODULE]: { brand_id: l.brand_id },
        })),
      );
    }
    if (brandId) {
      await link.create(
        productIds.map((product_id) => ({
          [Modules.PRODUCT]: { product_id },
          [BRAND_MODULE]: { brand_id: brandId },
        })),
      );
    }
    return new StepResponse(undefined, { productIds, brandId, previous });
  },
  async (undo, { container }) => {
    if (!undo) return;
    const link = container.resolve(ContainerRegistrationKeys.LINK);
    if (undo.brandId) {
      await link.dismiss(
        undo.productIds.map((product_id) => ({
          [Modules.PRODUCT]: { product_id },
          [BRAND_MODULE]: { brand_id: undo.brandId! },
        })),
      );
    }
    if (undo.previous.length) {
      await link.create(
        undo.previous.map((l) => ({
          [Modules.PRODUCT]: { product_id: l.product_id },
          [BRAND_MODULE]: { brand_id: l.brand_id },
        })),
      );
    }
  },
);
