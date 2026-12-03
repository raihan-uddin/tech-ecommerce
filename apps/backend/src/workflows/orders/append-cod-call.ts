import { Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";

// COD confirmation call notes on an order (#343). The server appends to `metadata.cod_call`, so
// two staff saving at once cannot overwrite each other (the route holds a lock per order).
// Never shown to customers: the store order routes drop every non-public metadata key.

export const COD_OUTCOMES = ["confirmed", "no_answer", "call_again", "cancel_requested"] as const;
export type CodOutcome = (typeof COD_OUTCOMES)[number];

export type CodCall = {
  note: string;
  outcome: CodOutcome;
  staff_id: string;
  staff_email: string | null;
  at: string;
};

type Input = { order_id: string; note: string; outcome: CodOutcome; actor: AuditActor };

const appendCodCallStep = createStep(
  "append-cod-call",
  async ({ order_id, note, outcome, actor }: Input, { container }) => {
    const orders = container.resolve(Modules.ORDER);
    const order = await orders.retrieveOrder(order_id, { select: ["id", "metadata"] });
    const previous = (order.metadata ?? null) as Record<string, unknown> | null;
    const [user] = actor.user_id
      ? await container
          .resolve(Modules.USER)
          .listUsers({ id: actor.user_id }, { select: ["email"], take: 1 })
      : [];
    const call: CodCall = {
      note,
      outcome,
      staff_id: actor.user_id ?? "",
      staff_email: user?.email ?? null,
      at: new Date().toISOString(),
    };
    const calls = Array.isArray(previous?.cod_call) ? (previous.cod_call as CodCall[]) : [];
    const cod_call = [...calls, call];
    await orders.updateOrders(order_id, { metadata: { ...(previous ?? {}), cod_call } });
    return new StepResponse({ order_id, call, cod_call }, { order_id, previous });
  },
  async (undo, { container }) => {
    if (!undo) return;
    await container
      .resolve(Modules.ORDER)
      .updateOrders(undo.order_id, { metadata: undo.previous ?? {} });
  },
);

/** Appends one call and writes the audit entry (fail-closed: no entry, no change). */
export const appendCodCallWorkflow = createWorkflow("append-cod-call", (input: Input) => {
  const result = appendCodCallStep(input);
  recordAuditStep(
    transform({ input, result }, ({ input, result }) => ({
      actor: input.actor,
      action: "order.cod_call",
      entity_type: "order",
      entity_id: result.order_id,
      before: null,
      after: result.call,
    })),
  );
  return new WorkflowResponse(result);
});
