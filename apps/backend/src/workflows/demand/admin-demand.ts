import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { MedusaError } from "@medusajs/framework/utils";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { DEMAND_MODULE } from "../../modules/demand";
import type { AlertStatus, RequestStatus, TicketStatus } from "../../modules/demand/models/demand";
import type DemandModuleService from "../../modules/demand/service";

// Staff changes on the Demand board (`demand.edit`, #322). Audited fail-closed (#294).

type RequestInput = {
  id: string;
  status?: RequestStatus;
  staff_note?: string | null;
  actor: AuditActor;
};

const updateRequestStep = createStep(
  "update-product-request",
  async ({ id, status, staff_note }: RequestInput, { container }) => {
    const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
    const current = await demand.retrieveProductRequest(id); // 404 when unknown
    const before = { status: current.status, staff_note: current.staff_note };
    const change = {
      ...(status !== undefined ? { status } : {}),
      ...(staff_note !== undefined ? { staff_note } : {}),
    };
    const updated = await demand.updateProductRequests({ id, ...change });
    return new StepResponse(
      { request: updated, before, after: { ...before, ...change } },
      { id, before },
    );
  },
  async (undo, { container }) => {
    if (!undo) return;
    await container
      .resolve<DemandModuleService>(DEMAND_MODULE)
      .updateProductRequests({ id: undo.id, ...undo.before });
  },
);

export const updateProductRequestWorkflow = createWorkflow(
  "update-product-request",
  (input: RequestInput) => {
    const result = updateRequestStep(input);
    recordAuditStep(
      transform({ input, result }, ({ input, result }) => ({
        actor: input.actor,
        action: "demand.request.update",
        entity_type: "product_request",
        entity_id: input.id,
        before: result.before,
        after: result.after,
      })),
    );
    return new WorkflowResponse(transform({ result }, ({ result }) => result.request));
  },
);

type TicketInput = {
  id: string;
  status?: TicketStatus;
  staff_note?: string | null;
  actor: AuditActor;
};

const updateTicketStep = createStep(
  "update-contact-ticket",
  async ({ id, status, staff_note }: TicketInput, { container }) => {
    const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
    const current = await demand.retrieveContactTicket(id); // 404 when unknown
    // Audit records status and the staff note only. Name, phone, email and the message stay out.
    const before = { status: current.status, staff_note: current.staff_note };
    const change = {
      ...(status !== undefined ? { status } : {}),
      ...(staff_note !== undefined ? { staff_note } : {}),
    };
    const updated = await demand.updateContactTickets({ id, ...change });
    const ticket = Array.isArray(updated) ? updated[0] : updated;
    return new StepResponse({ ticket, before, after: { ...before, ...change } }, { id, before });
  },
  async (undo, { container }) => {
    if (!undo) return;
    await container
      .resolve<DemandModuleService>(DEMAND_MODULE)
      .updateContactTickets({ id: undo.id, ...undo.before });
  },
);

export const updateContactTicketWorkflow = createWorkflow(
  "update-contact-ticket",
  (input: TicketInput) => {
    const result = updateTicketStep(input);
    recordAuditStep(
      transform({ input, result }, ({ input, result }) => ({
        actor: input.actor,
        action: "demand.ticket.update",
        entity_type: "contact_ticket",
        entity_id: input.id,
        before: result.before,
        after: result.after,
      })),
    );
    return new WorkflowResponse(transform({ result }, ({ result }) => result.ticket));
  },
);

type LeadInput = TicketInput;

const updateLeadStep = createStep(
  "update-builder-lead",
  async ({ id, status, staff_note }: LeadInput, { container }) => {
    const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
    const current = await demand.retrieveBuilderLead(id); // 404 when unknown
    // Audit records status and the staff note only. Name, phone, area and the note stay out.
    const before = { status: current.status, staff_note: current.staff_note };
    const change = {
      ...(status !== undefined ? { status } : {}),
      ...(staff_note !== undefined ? { staff_note } : {}),
    };
    const updated = await demand.updateBuilderLeads({ id, ...change });
    const lead = Array.isArray(updated) ? updated[0] : updated;
    return new StepResponse({ lead, before, after: { ...before, ...change } }, { id, before });
  },
  async (undo, { container }) => {
    if (!undo) return;
    await container
      .resolve<DemandModuleService>(DEMAND_MODULE)
      .updateBuilderLeads({ id: undo.id, ...undo.before });
  },
);

/** Staff change a builder lead's status or staff note (issue 610). Audited fail-closed. */
export const updateBuilderLeadWorkflow = createWorkflow(
  "update-builder-lead",
  (input: LeadInput) => {
    const result = updateLeadStep(input);
    recordAuditStep(
      transform({ input, result }, ({ input, result }) => ({
        actor: input.actor,
        action: "demand.lead.update",
        entity_type: "builder_lead",
        entity_id: input.id,
        before: result.before,
        after: result.after,
      })),
    );
    return new WorkflowResponse(transform({ result }, ({ result }) => result.lead));
  },
);

type AlertInput = { id: string; status: AlertStatus; actor: AuditActor };

/** A sent or failed alert can be re-armed: it waits again and gets a fresh email (issue 857). */
const REARMABLE: AlertStatus[] = ["notified", "failed"];

const alreadyWaiting = () =>
  new MedusaError(
    MedusaError.Types.DUPLICATE_ERROR,
    "This customer is already waiting for this product",
  );

/**
 * Postgres unique violation (23505), raw or as Medusa's error mapper rewrites it: INVALID_DATA
 * "… already exists." That message names the email, so it must not reach staff as is.
 */
const isUniqueViolation = (err: unknown) => {
  const e = err as { code?: string; type?: string; message?: string } | null;
  return (
    e?.code === "23505" ||
    (e?.type === MedusaError.Types.INVALID_DATA && /already exists\.$/.test(e.message ?? ""))
  );
};

const updateAlertStep = createStep(
  "update-stock-alert-status",
  async ({ id, status }: AlertInput, { container }) => {
    const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
    const current = await demand.retrieveStockAlert(id);
    const before = {
      status: current.status,
      notified_at: current.notified_at,
      rearm_count: current.rearm_count,
    };
    let after: typeof before;
    if (status === "active") {
      // Re-arm: `rearm_count` is part of the email key, so the email is sent again.
      if (!REARMABLE.includes(current.status)) {
        throw new MedusaError(
          MedusaError.Types.NOT_ALLOWED,
          "Only a notified or failed alert can be re-armed",
        );
      }
      const [waiting] = await demand.listStockAlerts(
        {
          id: { $ne: id },
          variant_id: current.variant_id,
          status: "active",
          ...(current.customer_id
            ? { customer_id: current.customer_id }
            : { customer_id: null, email: current.email }),
        },
        { select: ["id"], take: 1 },
      );
      if (waiting) throw alreadyWaiting();
      after = { status, notified_at: null, rearm_count: current.rearm_count + 1 };
    } else {
      after = {
        status,
        notified_at:
          status === "notified" ? (current.notified_at ?? new Date()) : current.notified_at,
        rearm_count: current.rearm_count,
      };
    }
    const updated = await demand.updateStockAlerts({ id, ...after }).catch((err: unknown) => {
      // A sign-up between the check above and this write hits the unique index (23505).
      throw status === "active" && isUniqueViolation(err) ? alreadyWaiting() : err;
    });
    return new StepResponse({ alert: updated, before, after }, { id, before });
  },
  async (undo, { container }) => {
    if (!undo) return;
    await container
      .resolve<DemandModuleService>(DEMAND_MODULE)
      .updateStockAlerts({ id: undo.id, ...undo.before });
  },
);

export const updateStockAlertWorkflow = createWorkflow(
  "update-stock-alert-status",
  (input: AlertInput) => {
    const result = updateAlertStep(input);
    recordAuditStep(
      transform({ input, result }, ({ input, result }) => ({
        actor: input.actor,
        action: input.status === "active" ? "demand.alert.rearm" : "demand.alert.update",
        entity_type: "stock_alert",
        entity_id: input.id,
        before: result.before,
        after: result.after,
      })),
    );
    return new WorkflowResponse(transform({ result }, ({ result }) => result.alert));
  },
);
