import { Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";

// Internal staff notes on an order (#755), stored like the COD call notes (#343): the server
// appends to `metadata.staff_notes` under a lock per order, so notes are append only. Never shown
// to customers: the store order routes keep only allowlisted metadata keys (lib/order-privacy.ts).

export type StaffNote = {
  text: string;
  staff_id: string;
  staff_name: string;
  at: string;
};

export const STAFF_NOTE_MAX = 1000;

type Input = { order_id: string; text: string; actor: AuditActor };

const appendStaffNoteStep = createStep(
  "append-staff-note",
  async ({ order_id, text, actor }: Input, { container }) => {
    const orders = container.resolve(Modules.ORDER);
    const order = await orders.retrieveOrder(order_id, { select: ["id", "metadata"] });
    const previous = (order.metadata ?? null) as Record<string, unknown> | null;
    const [user] = actor.user_id
      ? await container
          .resolve(Modules.USER)
          .listUsers(
            { id: actor.user_id },
            { select: ["first_name", "last_name", "email"], take: 1 },
          )
      : [];
    const name = [user?.first_name, user?.last_name].filter(Boolean).join(" ").trim();
    const note: StaffNote = {
      text,
      staff_id: actor.user_id ?? "",
      staff_name: name || user?.email || "",
      at: new Date().toISOString(),
    };
    const notes = Array.isArray(previous?.staff_notes) ? (previous.staff_notes as StaffNote[]) : [];
    const staff_notes = [...notes, note];
    await orders.updateOrders(order_id, { metadata: { ...(previous ?? {}), staff_notes } });
    return new StepResponse({ order_id, note, staff_notes }, { order_id, previous });
  },
  async (undo, { container }) => {
    if (!undo) return;
    await container
      .resolve(Modules.ORDER)
      .updateOrders(undo.order_id, { metadata: undo.previous ?? {} });
  },
);

/** Appends one note and writes the audit entry (fail-closed: no entry, no change). */
export const appendStaffNoteWorkflow = createWorkflow("append-staff-note", (input: Input) => {
  const result = appendStaffNoteStep(input);
  recordAuditStep(
    transform({ input, result }, ({ input, result }) => ({
      actor: input.actor,
      action: "order.note",
      entity_type: "order",
      entity_id: result.order_id,
      before: null,
      after: result.note,
    })),
  );
  return new WorkflowResponse(result);
});
