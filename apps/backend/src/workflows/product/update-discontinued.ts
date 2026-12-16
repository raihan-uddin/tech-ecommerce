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
import {
  discontinuedSnapshot,
  isRedirectedToSuccessor,
  validateReverseChain,
  validateSuccessorTarget,
  type DiscontinuedInput,
} from "../../lib/discontinued";

// Discontinued flag, successor product and 301 redirect flag on a product (issue 179).
// Uses `updateProductsWorkflow` so Medusa emits `product.updated`, triggering storefront
// revalidation (`product:<handle>`, `listing`) and Meilisearch reindex automatically.

type Input = {
  product_id: string;
  changes: DiscontinuedInput;
  actor: AuditActor;
};

const readAndValidateStep = createStep(
  "read-product-discontinued",
  async ({ product_id, changes }: Input, { container }) => {
    const products = container.resolve(Modules.PRODUCT);
    const [product] = await products.listProducts(
      { id: product_id },
      { select: ["id", "handle", "metadata"], take: 1 },
    );
    if (!product) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Product not found");

    let successor = null;
    if (changes.successor_id) {
      const [found] = await products.listProducts(
        { id: changes.successor_id },
        { select: ["id", "status", "metadata"], take: 1 },
      );
      successor = found
        ? { id: found.id, status: String(found.status), metadata: found.metadata ?? null }
        : null;
    }

    const err = validateSuccessorTarget(product_id, changes.successor_id, successor);
    if (err) throw new MedusaError(MedusaError.Types.INVALID_DATA, err);

    if (changes.redirect_to_successor) {
      const others = await products.listProducts({}, { select: ["id", "metadata"], take: 10_000 });
      const incoming = others
        .filter((o) => {
          if (o.id === product_id) return false;
          const m = (o.metadata ?? null) as Record<string, unknown> | null;
          return (
            isRedirectedToSuccessor(m) &&
            typeof m?.successor_id === "string" &&
            m.successor_id.trim() === product_id
          );
        })
        .map((o) => o.id);
      const revErr = validateReverseChain(changes.redirect_to_successor, incoming);
      if (revErr) throw new MedusaError(MedusaError.Types.INVALID_DATA, revErr);
    }

    const before = discontinuedSnapshot(product.metadata ?? null);
    return new StepResponse({
      before,
      after: changes,
      // Medusa merges metadata; an empty string clears successor_id.
      metadata: {
        manufacturer_discontinued: changes.manufacturer_discontinued,
        successor_id: changes.successor_id ?? "",
        redirect_to_successor: changes.redirect_to_successor,
      },
    });
  },
);

export const updateProductDiscontinuedWorkflow = createWorkflow(
  "update-product-discontinued",
  (input: Input) => {
    const read = readAndValidateStep(input);
    updateProductsWorkflow.runAsStep({
      input: transform({ input, read }, ({ input, read }) => ({
        selector: { id: input.product_id },
        update: { metadata: read.metadata },
      })),
    });
    recordAuditStep(
      transform({ input, read }, ({ input, read }) => ({
        actor: input.actor,
        action: "product.discontinued.update",
        entity_type: "product",
        entity_id: input.product_id,
        before: read.before,
        after: read.after,
      })),
    );
    return new WorkflowResponse(transform({ read }, ({ read }) => ({ discontinued: read.after })));
  },
);
