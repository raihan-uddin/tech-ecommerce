import { MedusaError, Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { updateProductsWorkflow } from "@medusajs/medusa/core-flows";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { PRODUCT_IN_STOCK_MIN, productInStockMin } from "../../lib/stock-state";

// A product's own low-stock level (issue 817): `metadata.in_stock_min`, or null for the shop's.
// Through `updateProductsWorkflow`, so Medusa emits `product.updated`: the search index and the
// product page follow, as for any product edit.

type Input = { product_id: string; in_stock_min: number | null; actor: AuditActor };

const readStep = createStep(
  "read-product-stock-threshold",
  async ({ product_id }: Input, { container }) => {
    const [product] = await container
      .resolve(Modules.PRODUCT)
      .listProducts({ id: product_id }, { select: ["id", "metadata"], take: 1 });
    if (!product) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Product not found");
    return new StepResponse({ before: productInStockMin(product.metadata) });
  },
);

export const updateProductStockThresholdWorkflow = createWorkflow(
  "update-product-stock-threshold",
  (input: Input) => {
    const read = readStep(input);
    updateProductsWorkflow.runAsStep({
      input: transform({ input }, ({ input }) => ({
        selector: { id: input.product_id },
        // Medusa merges metadata; an empty string removes the key.
        update: { metadata: { [PRODUCT_IN_STOCK_MIN]: input.in_stock_min ?? "" } },
      })),
    });
    recordAuditStep(
      transform({ input, read }, ({ input, read }) => ({
        actor: input.actor,
        action: "product.stock_threshold.update",
        entity_type: "product",
        entity_id: input.product_id,
        before: { in_stock_min: read.before },
        after: { in_stock_min: input.in_stock_min },
      })),
    );
    return new WorkflowResponse(transform({ input }, ({ input }) => input.in_stock_min));
  },
);
