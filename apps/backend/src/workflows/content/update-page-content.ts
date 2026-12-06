import { MedusaError, Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import {
  updateProductCategoriesWorkflow,
  updateProductsWorkflow,
} from "@medusajs/medusa/core-flows";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { contentSnapshot, isCleared } from "../../lib/page-content";

// Staff-written page content (issues 309, 304, 303): the metadata keys the storefront reads.
// The write is Medusa's own update workflow, so the search index and the storefront cache follow
// through the usual product and category events; the audit entry (before and after of the keys
// sent) is written last, and a failed audit write undoes the update.

type Changes = Record<string, unknown>;

type ProductInput = {
  product_id: string;
  action: "product.seo.update" | "product.content.update";
  /** Validated by lib/page-content: only the keys to change. */
  changes: Changes;
  actor: AuditActor;
};

const invalid = (message: string) => new MedusaError(MedusaError.Types.INVALID_DATA, message);

const readProductStep = createStep(
  "read-product-page-content",
  async ({ product_id, changes }: ProductInput, { container }) => {
    const products = container.resolve(Modules.PRODUCT);
    const [product] = await products.listProducts(
      { id: product_id },
      { select: ["id", "handle", "metadata"], take: 1 },
    );
    if (!product) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Product not found");

    // "Compare with" holds handles: the product page links only products that exist.
    const handles = Array.isArray(changes.compare_with) ? (changes.compare_with as string[]) : [];
    if (handles.includes(product.handle)) {
      throw invalid("compare_with: a product cannot be compared with itself");
    }
    if (handles.length) {
      const found = await products.listProducts({ handle: handles }, { select: ["handle"] });
      const known = new Set(found.map((p) => p.handle));
      const unknown = handles.filter((h) => !known.has(h));
      if (unknown.length) {
        throw invalid(`compare_with: no product with the handle ${unknown.join(", ")}`);
      }
    }
    return new StepResponse({
      before: contentSnapshot(product.metadata ?? {}, Object.keys(changes)),
      after: contentSnapshot(changes, Object.keys(changes)),
      // Medusa merges product metadata; an empty string removes the key.
      metadata: Object.fromEntries(
        Object.entries(changes).map(([k, v]) => [k, isCleared(v) ? "" : v]),
      ),
    });
  },
);

export const updateProductPageContentWorkflow = createWorkflow(
  "update-product-page-content",
  (input: ProductInput) => {
    const read = readProductStep(input);
    updateProductsWorkflow.runAsStep({
      input: transform({ input, read }, ({ input, read }) => ({
        selector: { id: input.product_id },
        update: { metadata: read.metadata },
      })),
    });
    recordAuditStep(
      transform({ input, read }, ({ input, read }) => ({
        actor: input.actor,
        action: input.action,
        entity_type: "product",
        entity_id: input.product_id,
        before: read.before,
        after: read.after,
      })),
    );
    return new WorkflowResponse(transform({ read }, ({ read }) => ({ content: read.after })));
  },
);

type CategoryInput = { category_id: string; changes: Changes; actor: AuditActor };

const readCategoryStep = createStep(
  "read-category-page-content",
  async ({ category_id, changes }: CategoryInput, { container }) => {
    const [category] = await container
      .resolve(Modules.PRODUCT)
      .listProductCategories(
        { id: category_id },
        { select: ["id", "handle", "description", "metadata"], take: 1 },
      );
    if (!category) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Category not found");

    // `description` (the English intro) is the category's own column; the rest is metadata.
    // Medusa replaces category metadata as a whole, so the other keys are carried over.
    const { description, ...meta } = changes;
    const metadata: Record<string, unknown> = { ...(category.metadata ?? {}) };
    for (const [k, v] of Object.entries(meta)) {
      if (isCleared(v)) delete metadata[k];
      else metadata[k] = v;
    }
    const keys = Object.keys(changes);
    return new StepResponse({
      handle: category.handle,
      before: contentSnapshot({ ...category.metadata, description: category.description }, keys),
      after: contentSnapshot(changes, keys),
      update: {
        ...(Object.keys(meta).length ? { metadata } : {}),
        ...(typeof description === "string" ? { description } : {}),
      },
    });
  },
);

export const updateCategoryPageContentWorkflow = createWorkflow(
  "update-category-page-content",
  (input: CategoryInput) => {
    const read = readCategoryStep(input);
    updateProductCategoriesWorkflow.runAsStep({
      input: transform({ input, read }, ({ input, read }) => ({
        selector: { id: input.category_id },
        update: read.update,
      })),
    });
    recordAuditStep(
      transform({ input, read }, ({ input, read }) => ({
        actor: input.actor,
        action: "category.content.update",
        entity_type: "product_category",
        entity_id: input.category_id,
        before: read.before,
        after: read.after,
      })),
    );
    return new WorkflowResponse(
      transform({ read }, ({ read }) => ({ handle: read.handle, content: read.after })),
    );
  },
);
