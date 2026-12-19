import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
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

type AlertInput = { id: string; status: AlertStatus; actor: AuditActor };

const updateAlertStep = createStep(
  "update-stock-alert-status",
  async ({ id, status }: AlertInput, { container }) => {
    const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
    const current = await demand.retrieveStockAlert(id);
    const before = { status: current.status, notified_at: current.notified_at };
    const after = {
      status,
      notified_at:
        status === "notified" ? (current.notified_at ?? new Date()) : current.notified_at,
    };
    const updated = await demand.updateStockAlerts({ id, ...after });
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
        action: "demand.alert.update",
        entity_type: "stock_alert",
        entity_id: input.id,
        before: result.before,
        after: result.after,
      })),
    );
    return new WorkflowResponse(transform({ result }, ({ result }) => result.alert));
  },
);
