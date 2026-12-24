import { Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { restoreOrderMetadataKey, writeOrderMetadataKey } from "../../lib/order-metadata";

// COD confirmation call notes on an order (#343). The server appends to `metadata.cod_call`, so
// two staff saving at once cannot overwrite each other (the route holds the order's metadata
// lock, lib/order-metadata.ts, issue 1539).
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
    const { before, after: cod_call } = await writeOrderMetadataKey(
      container,
      order_id,
      "cod_call",
      (current) => [...(Array.isArray(current) ? (current as CodCall[]) : []), call],
    );
    return new StepResponse({ order_id, call, cod_call }, { order_id, before });
  },
  async (undo, { container }) => {
    if (!undo) return;
    await restoreOrderMetadataKey(container, undo.order_id, "cod_call", undo.before);
  },
);

/**
 * Appends one call and writes the audit entry (fail-closed: no entry, no change). The entry has the
 * outcome and the time, never the note's text (see append-staff-note.ts).
 */
export const appendCodCallWorkflow = createWorkflow("append-cod-call", (input: Input) => {
  const result = appendCodCallStep(input);
  recordAuditStep(
    transform({ input, result }, ({ input, result }) => ({
      actor: input.actor,
      action: "order.cod_call",
      entity_type: "order",
      entity_id: result.order_id,
      before: null,
      after: { outcome: result.call.outcome, at: result.call.at },
    })),
  );
  return new WorkflowResponse(result);
});
