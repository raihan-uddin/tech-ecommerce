import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { batchInventoryItemLevelsWorkflow } from "@medusajs/medusa/core-flows";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { withStockLock } from "../../lib/stock-lock";
import { EXPECTED_RESTOCK_MODULE } from "../../modules/expected-restock";
import type { ExpectedRestockStatus } from "../../modules/expected-restock/models/expected-restock";
import type ExpectedRestockModuleService from "../../modules/expected-restock/service";
import { syncSearchStep } from "../search/sync-search-step";

// Expected restock records (issue 319, `stock.edit`). Every write is audited (fail-closed: the
// audit step is after the write, so a failed audit undoes it), then the product's search entry
// and page follow, because an open record decides whether the shop shows "Expected ~date".

export type ExpectedRestockRow = {
  id: string;
  variant_id: string;
  quantity: number;
  expected_date: string;
  supplier_name: string | null;
  reference: string | null;
  status: ExpectedRestockStatus;
  received_quantity: number | null;
};

const pick = (r: ExpectedRestockRow): ExpectedRestockRow => ({
  id: r.id,
  variant_id: r.variant_id,
  quantity: r.quantity,
  expected_date: r.expected_date,
  supplier_name: r.supplier_name ?? null,
  reference: r.reference ?? null,
  status: r.status,
  received_quantity: r.received_quantity ?? null,
});

const records = (c: MedusaContainer) =>
  c.resolve<ExpectedRestockModuleService>(EXPECTED_RESTOCK_MODULE);

/**
 * Runs a write on one record (edit, cancel, receive) alone, so a receive racing a cancel or a
 * second receive cannot both find it open: inside the lock every workflow reads the record's
 * status again before it writes. Two records of one product received at once are kept apart by
 * the stock lock the receive takes inside this one (`receiveExpectedRestock`).
 */
export const withExpectedRestockLock = <T>(
  container: MedusaContainer,
  id: string,
  job: () => Promise<T>,
) => container.resolve(Modules.LOCKING).execute(`expected-restock:${id}`, job);

const invalid = (message: string) => new MedusaError(MedusaError.Types.INVALID_DATA, message);

type Variant = {
  id: string;
  sku?: string | null;
  manage_inventory?: boolean | null;
  inventory_items?: {
    inventory_item_id: string;
    inventory?: {
      location_levels?: { id: string; location_id: string; stocked_quantity?: unknown }[] | null;
    } | null;
  }[];
};

/** The variant with its stock levels; refused when its stock is not tracked. */
async function trackedVariant(container: MedusaContainer, variantId: string): Promise<Variant> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_variant",
    fields: [
      "id",
      "sku",
      "manage_inventory",
      "inventory_items.inventory_item_id",
      "inventory_items.inventory.location_levels.id",
      "inventory_items.inventory.location_levels.location_id",
      "inventory_items.inventory.location_levels.stocked_quantity",
    ],
    filters: { id: variantId },
  });
  const variant = (data as Variant[])[0];
  if (!variant) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Product variant not found");
  // One inventory item per product, as the stock count (issue 318): kits are not received here.
  if (variant.manage_inventory === false || variant.inventory_items?.length !== 1) {
    throw invalid("This product's stock is not tracked, so no restock can be expected for it.");
  }
  return variant;
}

type Fields = {
  quantity: number;
  expected_date: string;
  supplier_name?: string | null | undefined;
  reference?: string | null | undefined;
};

type CreateInput = { data: Fields & { variant_id: string }; actor: AuditActor };

const createStepFn = createStep(
  "create-expected-restock",
  async ({ data }: CreateInput, { container }) => {
    await trackedVariant(container, data.variant_id);
    const row = await records(container).createExpectedRestocks({
      variant_id: data.variant_id,
      quantity: data.quantity,
      expected_date: data.expected_date,
      supplier_name: data.supplier_name ?? null,
      reference: data.reference ?? null,
    });
    return new StepResponse(pick(row), row.id);
  },
  async (id, { container }) => {
    if (id) await records(container).deleteExpectedRestocks(id);
  },
);

export const createExpectedRestockWorkflow = createWorkflow(
  "create-expected-restock",
  (input: CreateInput) => {
    const created = createStepFn(input);
    recordAuditStep(
      transform({ input, created }, ({ input, created }) => ({
        actor: input.actor,
        action: "expected_restock.create",
        entity_type: "expected_restock",
        entity_id: created.id,
        after: created,
      })),
    );
    syncSearchStep(
      transform({ created }, ({ created }) => ({ variant_ids: [created.variant_id] })),
    );
    return new WorkflowResponse(created);
  },
);

/** The record, refused unless it is still open: a received or cancelled record is history. */
async function openRecord(container: MedusaContainer, id: string): Promise<ExpectedRestockRow> {
  const row = pick(await records(container).retrieveExpectedRestock(id));
  if (row.status !== "open") {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      `This record is already ${row.status} and can no longer be changed.`,
    );
  }
  return row;
}

type Change = { before: ExpectedRestockRow; after: ExpectedRestockRow };

/** Writes `patch` on an open record; undone by writing the old values back. */
const changeStep = createStep(
  "change-expected-restock",
  async (
    { id, patch }: { id: string; patch: Partial<Omit<ExpectedRestockRow, "id" | "variant_id">> },
    { container },
  ): Promise<StepResponse<Change, ExpectedRestockRow>> => {
    const before = await openRecord(container, id);
    const after = pick(await records(container).updateExpectedRestocks({ id, ...patch }));
    return new StepResponse({ before, after }, before);
  },
  async (before, { container }) => {
    if (before) await records(container).updateExpectedRestocks(before);
  },
);

type UpdateInput = { id: string; data: Partial<Fields>; actor: AuditActor };

/** Edits an open record: quantity, date, supplier or reference. */
export const updateExpectedRestockWorkflow = createWorkflow(
  "update-expected-restock",
  (input: UpdateInput) => {
    const change = changeStep(
      transform({ input }, ({ input }) => ({ id: input.id, patch: input.data })),
    );
    recordAuditStep(
      transform({ input, change }, ({ input, change }) => ({
        actor: input.actor,
        action: "expected_restock.update",
        entity_type: "expected_restock",
        entity_id: input.id,
        before: change.before,
        after: change.after,
      })),
    );
    syncSearchStep(
      transform({ change }, ({ change }) => ({ variant_ids: [change.after.variant_id] })),
    );
    return new WorkflowResponse(transform({ change }, ({ change }) => change.after));
  },
);

/** Cancels an open record: the purchase is off, so the shop stops showing "Expected". */
export const cancelExpectedRestockWorkflow = createWorkflow(
  "cancel-expected-restock",
  (input: { id: string; actor: AuditActor }) => {
    const change = changeStep(
      transform({ input }, ({ input }) => ({ id: input.id, patch: { status: "cancelled" } })),
    );
    recordAuditStep(
      transform({ input, change }, ({ input, change }) => ({
        actor: input.actor,
        action: "expected_restock.cancel",
        entity_type: "expected_restock",
        entity_id: input.id,
        before: change.before,
        after: change.after,
      })),
    );
    syncSearchStep(
      transform({ change }, ({ change }) => ({ variant_ids: [change.after.variant_id] })),
    );
    return new WorkflowResponse(transform({ change }, ({ change }) => change.after));
  },
);

type ReceiveInput = {
  id: string;
  location_id: string;
  /** Units that arrived; the record's quantity when left out. */
  quantity?: number | undefined;
  actor: AuditActor;
};

type ReceivePlan = {
  quantity: number;
  sku: string | null;
  inventory_item_id: string;
  level_id: string | null;
  from: number;
  to: number;
};

/** What receiving will write. Reads only. */
const planReceiveStep = createStep(
  "plan-expected-restock-receive",
  async ({ id, location_id, quantity }: ReceiveInput, { container }) => {
    const record = await openRecord(container, id);
    const [location] = await container
      .resolve(Modules.STOCK_LOCATION)
      .listStockLocations({ id: location_id }, { select: ["id"], take: 1 });
    if (!location) throw invalid("Stock location not found.");
    const variant = await trackedVariant(container, record.variant_id);
    const item = variant.inventory_items![0]!;
    const level = item.inventory?.location_levels?.find((l) => l.location_id === location_id);
    const from = Number(level?.stocked_quantity ?? 0);
    const received = quantity ?? record.quantity;
    const plan: ReceivePlan = {
      quantity: received,
      sku: variant.sku ?? null,
      inventory_item_id: item.inventory_item_id,
      level_id: level?.id ?? null,
      from,
      to: from + received,
    };
    return new StepResponse(plan);
  },
);

/**
 * Closes a record as received: the arrived units are added to the stock of one location (through
 * Medusa's inventory workflow, so the back-in-stock notices, the search index and the storefront
 * follow), the record is closed, and one audit entry holds both the record and the stock change.
 */
export const receiveExpectedRestockWorkflow = createWorkflow(
  "receive-expected-restock",
  (input: ReceiveInput) => {
    const plan = planReceiveStep(input);
    const change = changeStep(
      transform({ input, plan }, ({ input, plan }) => ({
        id: input.id,
        patch: { status: "received", received_quantity: plan.quantity },
      })),
    );
    batchInventoryItemLevelsWorkflow.runAsStep({
      input: transform({ input, plan }, ({ input, plan }) => {
        const level = {
          inventory_item_id: plan.inventory_item_id,
          location_id: input.location_id,
          stocked_quantity: plan.to,
        };
        return {
          create: plan.level_id ? [] : [level],
          update: plan.level_id ? [{ id: plan.level_id, ...level }] : [],
          delete: [],
        };
      }),
    });
    recordAuditStep(
      transform({ input, plan, change }, ({ input, plan, change }) => ({
        actor: input.actor,
        action: "expected_restock.receive",
        entity_type: "expected_restock",
        entity_id: input.id,
        before: { ...change.before, stocked_quantity: plan.from },
        after: {
          ...change.after,
          stocked_quantity: plan.to,
          sku: plan.sku,
          location_id: input.location_id,
          inventory_item_id: plan.inventory_item_id,
        },
      })),
    );
    return new WorkflowResponse(
      transform({ plan, change }, ({ plan, change }) => ({
        expected_restock: change.after,
        stocked_quantity: plan.to,
      })),
    );
  },
);

/**
 * Receives a record under its own lock, then the stock lock of its product (issue 1622: the one
 * every stock write takes), so the level the workflow reads is still the level it adds to.
 */
export const receiveExpectedRestock = (container: MedusaContainer, input: ReceiveInput) =>
  withExpectedRestockLock(container, input.id, async () => {
    const record = await openRecord(container, input.id);
    const variant = await trackedVariant(container, record.variant_id);
    return withStockLock(container, [variant.inventory_items![0]!.inventory_item_id], () =>
      receiveExpectedRestockWorkflow(container).run({ input }),
    );
  });
