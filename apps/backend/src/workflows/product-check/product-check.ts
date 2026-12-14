import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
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
  applyFlag,
  applyResolve,
  undoCheck,
  type CheckUndo,
  type CheckView,
} from "../../lib/product-check-store";
import type { FlagInput } from "../../lib/product-checks";

// Flag a product for a staff data check, and mark it checked (staff only, not metadata). Each
// change and its audit entry are one workflow: if the audit entry cannot be written, the check
// row and the draft status go back as they were (fail-closed).

type FlagWorkflowInput = { product_id: string; input: FlagInput; actor: AuditActor };
type Saved = { before: CheckView | null; after: CheckView };

const flagStep = createStep(
  "product-check-flag",
  async ({ product_id, input, actor }: FlagWorkflowInput, { container }) => {
    const { before, after, undo } = await applyFlag(container, product_id, input, actor.user_id);
    return new StepResponse<Saved, CheckUndo>({ before, after }, undo);
  },
  async (undo, { container }) => {
    if (undo) await undoCheck(container, undo);
  },
);

/** Sets the product to draft through the core workflow (search and cache follow). */
export async function setProductStatus(
  container: MedusaContainer,
  productId: string,
  status: "draft" | "published",
): Promise<void> {
  await updateProductsWorkflow(container).run({
    input: { selector: { id: productId }, update: { status } },
  });
}

const draftStep = createStep(
  "product-check-draft",
  async ({ product_id, draft }: { product_id: string; draft: boolean }, { container }) => {
    if (!draft) return new StepResponse({ set_to_draft: false }, null);
    const { data } = await container
      .resolve(ContainerRegistrationKeys.QUERY)
      .graph({ entity: "product", fields: ["id", "status"], filters: { id: product_id } });
    const status = (data[0] as { status: string } | undefined)?.status;
    if (!status || status === "draft") return new StepResponse({ set_to_draft: false }, null);
    await setProductStatus(container, product_id, "draft");
    return new StepResponse({ set_to_draft: true }, { product_id, status });
  },
  async (undo, { container }) => {
    if (undo) await setProductStatus(container, undo.product_id, undo.status as "published");
  },
);

export const flagProductCheckWorkflow = createWorkflow(
  "product-check-flag",
  (input: FlagWorkflowInput) => {
    const saved = flagStep(input);
    const drafted = draftStep(
      transform({ input }, ({ input }) => ({
        product_id: input.product_id,
        draft: input.input.draft === true,
      })),
    );
    recordAuditStep(
      transform({ input, saved, drafted }, ({ input, saved, drafted }) => ({
        actor: input.actor,
        action: "product.check.flag",
        entity_type: "product",
        entity_id: input.product_id,
        before: saved.before,
        after: { ...saved.after, set_to_draft: drafted.set_to_draft },
      })),
    );
    return new WorkflowResponse(
      transform({ saved, drafted }, ({ saved, drafted }) => ({
        check: saved.after,
        set_to_draft: drafted.set_to_draft,
      })),
    );
  },
);

type ResolveInput = { product_id: string; actor: AuditActor };

const resolveStep = createStep(
  "product-check-resolve",
  async ({ product_id, actor }: ResolveInput, { container }) => {
    const { before, after, undo } = await applyResolve(container, product_id, actor.user_id);
    return new StepResponse<Saved, CheckUndo>({ before, after }, undo);
  },
  async (undo, { container }) => {
    if (undo) await undoCheck(container, undo);
  },
);

export const resolveProductCheckWorkflow = createWorkflow(
  "product-check-resolve",
  (input: ResolveInput) => {
    const saved = resolveStep(input);
    recordAuditStep(
      transform({ input, saved }, ({ input, saved }) => ({
        actor: input.actor,
        action: "product.check.resolve",
        entity_type: "product",
        entity_id: input.product_id,
        before: saved.before,
        after: saved.after,
      })),
    );
    return new WorkflowResponse(transform({ saved }, ({ saved }) => ({ check: saved.after })));
  },
);
