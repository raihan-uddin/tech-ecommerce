import { MedusaError, Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  when,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { restoreOrderMetadataKey, writeOrderMetadataKey } from "../../lib/order-metadata";
import {
  STOCK_SHORT_SOLVED,
  stockShortOf,
  USE_RESERVED,
  type MissingProduct,
  type StaffMark,
} from "../../lib/stock-short";

const ACTION = {
  [STOCK_SHORT_SOLVED]: "order.stock_short_solved",
  [USE_RESERVED]: "order.use_reserved_pieces",
};
type Input = {
  order_id: string;
  actor: AuditActor;
  mark: keyof typeof ACTION;
  /** The missing products were packed; else a staff member did it. */
  packed?: boolean;
};
type Result = { changed: boolean; products: MissingProduct[]; value: StaffMark };
type Undo = { order_id: string; mark: string; before: unknown };

const markStep = createStep(
  "mark-short-order",
  async (
    { order_id, actor, mark }: Input,
    { container },
  ): Promise<StepResponse<Result, Undo | null>> => {
    const { metadata } = await container
      .resolve(Modules.ORDER)
      .retrieveOrder(order_id, { select: ["id", "metadata"] });
    const products = stockShortOf(metadata);
    if (!products.length) {
      throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "Nothing was missing on this order.");
    }
    // A second press, or packed after it was solved: the first answer stays.
    const known = metadata![mark] as StaffMark | undefined;
    if (known) return new StepResponse({ changed: false, products, value: known }, null);
    const { before, after } = await writeOrderMetadataKey(
      container,
      order_id,
      mark,
      (): StaffMark => ({ at: new Date().toISOString(), by: actor.user_id }),
    );
    return new StepResponse({ changed: true, products, value: after }, { order_id, mark, before });
  },
  async (undo, { container }) => {
    if (undo) await restoreOrderMetadataKey(container, undo.order_id, undo.mark, undo.before);
  },
);

/**
 * What staff decided about a paid order that was placed with too little stock (issue 2169): the
 * missing products are dealt with, or the order may take pieces other orders have reserved. Two
 * separate marks; the activity log says who and when. Call it under `withOrderMetadataLock`.
 */
export const markShortOrderWorkflow = createWorkflow("mark-short-order", (input: Input) => {
  const result = markStep(input);
  when({ result }, ({ result }) => result.changed).then(() => {
    recordAuditStep(
      transform({ input, result }, ({ input, result }) => ({
        actor: input.actor,
        action: ACTION[input.mark],
        entity_type: "order",
        entity_id: input.order_id,
        before: null,
        after: {
          products: result.products,
          ...(input.mark === STOCK_SHORT_SOLVED && { how: input.packed ? "packed" : "by staff" }),
        },
      })),
    );
  });
  return new WorkflowResponse(transform({ result }, ({ result }) => result.value));
});
