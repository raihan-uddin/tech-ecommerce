import { updateProductsStepId, updateProductsWorkflowId } from "@medusajs/medusa/core-flows";
import type { MedusaContainer } from "@medusajs/framework/types";
import { refuseOrdersNotHeld, relinkLastItems, variantsSwitchedOn } from "../../lib/count-again";
import { requireStepHandler } from "./slug-redirects";

// Counting switched on again through `updateProductsWorkflow` (issue 2427): `POST
// /admin/products/batch` and the product CSV import (both import routes run it through
// `batchProductsWorkflow`). As on the variant routes (lib/count-again.ts), a variant that was
// counted before gets the stock items of its last unlinking back. Without them Medusa makes a new
// item with the variant's SKU, which the old item refuses: a 400 that left the variant counted
// with no stock item, so out of stock.
//
// The items are linked just before the products are written, for the variants the write switches
// on and that are still off then. Medusa's own step after it leaves a variant that has items alone.
// If the workflow fails after this, the links stay: a variant that is off ignores its items, and
// the next switch-on keeps them. Half a kit, and open orders placed while the variant was not
// counted (issue 2423), are refused before anything is written.

type StepArgs = { container: MedusaContainer; payload?: unknown };
const WRAPPED = Symbol.for("technova.countAgainProducts.wrapped");

const handler = requireStepHandler(
  updateProductsWorkflowId,
  updateProductsStepId,
  undefined,
  "Counting switched on again (count-again-products.ts)",
) as {
  invoke: (args: StepArgs) => Promise<unknown>;
} & Record<symbol, boolean>;
if (!handler[WRAPPED]) {
  handler[WRAPPED] = true;
  const invoke = handler.invoke;
  handler.invoke = async (args: StepArgs) => {
    const written = variantsSwitchedOn(args.payload);
    await refuseOrdersNotHeld(
      args.container,
      written.map((w) => w.variant_id),
    );
    await relinkLastItems(args.container, written);
    return invoke(args);
  };
}
