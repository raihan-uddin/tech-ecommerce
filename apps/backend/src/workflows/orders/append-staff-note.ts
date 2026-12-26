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

// Internal staff notes on an order (#755), stored like the COD call notes (#343): the server
// appends to `metadata.staff_notes` under the order's metadata lock (lib/order-metadata.ts, issue
// 1539), so notes are append only. Never shown
// to customers: the store order routes keep only allowlisted metadata keys (lib/order-privacy.ts).

export type StaffNote = {
  text: string;
  staff_id: string;
  staff_name: string;
  at: string;
};

export const STAFF_NOTE_MAX = 1000;

type Input = { order_id: string; text: string; actor: AuditActor };

/** The caller holds the order's metadata lock. */
export const appendStaffNoteStep = createStep(
  "append-staff-note",
  async ({ order_id, text, actor }: Input, { container }) => {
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
    const { before, after: staff_notes } = await writeOrderMetadataKey(
      container,
      order_id,
      "staff_notes",
      (current) => [...(Array.isArray(current) ? (current as StaffNote[]) : []), note],
    );
    return new StepResponse({ order_id, note, staff_notes }, { order_id, before });
  },
  async (undo, { container }) => {
    if (!undo) return;
    await restoreOrderMetadataKey(container, undo.order_id, "staff_notes", undo.before);
  },
);

/**
 * Appends one note and writes the audit entry (fail-closed: no entry, no change). The entry says
 * who and when, never the text: a note can hold a customer's details, and the log is kept for ever.
 */
export const appendStaffNoteWorkflow = createWorkflow("append-staff-note", (input: Input) => {
  const result = appendStaffNoteStep(input);
  recordAuditStep(
    transform({ input, result }, ({ input, result }) => ({
      actor: input.actor,
      action: "order.note",
      entity_type: "order",
      entity_id: result.order_id,
      before: null,
      after: { at: result.note.at },
    })),
  );
  return new WorkflowResponse(result);
});
