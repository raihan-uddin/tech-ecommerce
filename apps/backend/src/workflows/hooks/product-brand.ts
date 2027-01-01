import { updateProductsWorkflow } from "@medusajs/medusa/core-flows";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import { StepResponse } from "@medusajs/framework/workflows-sdk";
import productBrandLink from "../../links/product-brand";
import { BRAND_MODULE } from "../../modules/brand";
import type BrandModuleService from "../../modules/brand/service";
import { undoSlugRedirects, type SlugRedirectUndo } from "../redirect/redirect-admin";
import {
  applyPendingProductSlugRedirects,
  clearOutdatedContentMarks,
  pendingShippingProfiles,
  photosWritten,
  restoreContentMarks,
} from "./slug-redirects";

type BrandUndo = {
  productIds: string[];
  brandId: string | null;
  previous: { product_id: string; brand_id: string }[];
};

/**
 * Product → brand (#299) and automatic slug-change redirects (issue 852, composed here because
 * Medusa allows one handler per workflow hook name):
 * - `POST /admin/products/:id {additional_data: {brand_id}}` sets the product's one brand;
 *   `brand_id: null` removes it; no `brand_id` leaves it alone.
 * - Any product handle change records a one-hop 301 redirect and removes stale redirects on the
 *   new path.
 * - A changed description clears the `content_status` mark of the old text (issue 1739), unless
 *   the update comes with `additional_data: {description_approved: true}`: the catalogue loader
 *   says so for text the owner approved. Not accepted from the admin API.
 * - A shipping profile that was taken away becomes the shop's one again, and another one than
 *   checkout needs is refused (issue 1876).
 * - Written photos move the product's `updated_at` on (issue 2480).
 */
updateProductsWorkflow.hooks.productsUpdated(
  async ({ products, additional_data }, ctx) => {
    const { container } = ctx;
    const run = ctx as { runId?: string; transactionId?: string; eventGroupId?: string };
    // First, and not undone: a batch that fails keeps the photos it wrote (Medusa).
    await photosWritten(container, run);
    const profiles = await pendingShippingProfiles(container, run, products);
    let brandUndo: BrandUndo | undefined;
    const data = (additional_data ?? {}) as {
      brand_id?: string | null;
      description_approved?: boolean;
    };
    if ("brand_id" in data && data.brand_id !== undefined) {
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
      brandUndo = { productIds, brandId, previous };
    }

    const redirectUndo: SlugRedirectUndo | undefined = await applyPendingProductSlugRedirects(
      container,
      run,
    );
    const contentMarks = await clearOutdatedContentMarks(
      container,
      run,
      data.description_approved === true,
    );

    if (profiles.length) {
      await container.resolve(ContainerRegistrationKeys.LINK).create(profiles);
    }

    if (!brandUndo && !redirectUndo && !contentMarks && !profiles.length) {
      return new StepResponse(undefined);
    }
    return new StepResponse(undefined, { brandUndo, redirectUndo, contentMarks, profiles });
  },
  async (undo, ctx) => {
    if (!undo) return;
    const { container } = ctx;
    if (undo.profiles.length) {
      await container.resolve(ContainerRegistrationKeys.LINK).dismiss(undo.profiles);
    }
    if (undo.contentMarks) await restoreContentMarks(container, undo.contentMarks, ctx);
    if (undo.redirectUndo) {
      await undoSlugRedirects(container, undo.redirectUndo);
    }
    if (undo.brandUndo) {
      const link = container.resolve(ContainerRegistrationKeys.LINK);
      if (undo.brandUndo.brandId) {
        await link.dismiss(
          undo.brandUndo.productIds.map((product_id) => ({
            [Modules.PRODUCT]: { product_id },
            [BRAND_MODULE]: { brand_id: undo.brandUndo!.brandId! },
          })),
        );
      }
      if (undo.brandUndo.previous.length) {
        await link.create(
          undo.brandUndo.previous.map((l) => ({
            [Modules.PRODUCT]: { product_id: l.product_id },
            [BRAND_MODULE]: { brand_id: l.brand_id },
          })),
        );
      }
    }
  },
);
