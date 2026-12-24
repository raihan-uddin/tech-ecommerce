import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { capturePaymentWorkflow } from "@medusajs/medusa/core-flows";
import { recordAuditWithRetry, type AuditActor } from "./audit/record";
import { deliveredCod, PARCEL_COD_FIELDS, parcelOf, type OrderRow } from "./courier-api/booking";
import { courierName, isOwnDelivery } from "./couriers";
import { withOrderMetadataLock } from "./order-metadata";
import { COD_PROVIDER } from "./seed-store";

// Cash on Delivery money of delivered parcels (issue 499): what is not recorded yet, and recording
// several orders at once. Each order goes through the same workflow as "Cash received" on the order
// page, under the same order lock. Nothing here refunds.

/** Orders in one confirm; each takes a moment, and the request must end before the proxy gives up. */
export const MAX_COD_BATCH = 50;

export type CodCashRow = {
  order_id: string;
  display_id: number;
  delivered_at: string;
  /** Who has the cash: the courier, or the person typed under "Other". null = not written down. */
  courier: string | null;
  /** The shop's own people brought it (issue 483), and who, when staff wrote a name. */
  own_delivery: boolean;
  carried_by: string | null;
  tracking_number: string | null;
  /** The order's parcels; this row is about the one that collected the cash. */
  parcels: number;
  /** Whole taka to record; null = our records do not say, staff check the order. */
  amount: number | null;
};

export type CodCashResult = {
  order_id: string;
  display_id: number | null;
  /**
   * - `nothing_open`: recorded already, cancelled, or not delivered any more.
   * - `changed`: the amount is not the one staff confirmed.
   * - `check`: how much was collected is not certain any more.
   * - `failed`: an error, or the order was busy; the list shows whether it is still open.
   */
  result: "recorded" | "nothing_open" | "changed" | "check" | "failed";
  amount: number;
};

type CodPayment = NonNullable<
  NonNullable<OrderRow["payment_collections"]>[number]["payments"]
>[number];

const FIELDS = [
  ...PARCEL_COD_FIELDS,
  "display_id",
  "fulfillments.labels.tracking_number",
  "payment_collections.payments.id",
];
const READ_AT_ONCE = 100;

async function readOrders(container: MedusaContainer, ids: string[]): Promise<OrderRow[]> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: FIELDS,
    filters: { id: ids },
  });
  return data as unknown as OrderRow[];
}

/** The order's cash to record: its row, and the one payment it goes on. null = nothing to record. */
function cashOf(order: OrderRow): { row: CodCashRow; payment?: CodPayment } | null {
  const cash = deliveredCod(order);
  if (!cash) return null;
  const { parcel, amount } = cash;
  const own_delivery = isOwnDelivery(parcel.metadata?.courier);
  const carriedBy = parcel.metadata?.carried_by;
  const open = (order.payment_collections ?? [])
    .flatMap((c) => c.payments ?? [])
    .filter((p) => p.provider_id === COD_PROVIDER && !p.captured_at && !p.canceled_at);
  // More than one open payment (rare): recorded one by one on the order page.
  const payment = amount !== null && open.length === 1 ? open[0] : undefined;
  return {
    row: {
      order_id: order.id,
      display_id: order.display_id,
      delivered_at: new Date(parcel.delivered_at as string | Date).toISOString(),
      courier: courierName(parcel.metadata?.courier),
      own_delivery,
      carried_by: own_delivery && typeof carriedBy === "string" ? carriedBy.trim() || null : null,
      tracking_number: parcel.labels?.find((l) => l.tracking_number)?.tracking_number ?? null,
      parcels: parcelOf(order, parcel).count,
      amount: payment ? amount : null,
    },
    payment,
  };
}

/** Every order whose delivered parcel's cash is not recorded, oldest delivery first. */
export async function codCash(container: MedusaContainer): Promise<CodCashRow[]> {
  // From the payments not captured: every such order, however old, and none that is already paid.
  // Cancelled ones too: an order edit cancels the payment, and the cash is still to be recorded.
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "payment",
    fields: ["payment_collection.order.id"],
    filters: { provider_id: COD_PROVIDER, captured_at: null },
  });
  const payments = data as unknown as { payment_collection?: { order?: { id: string } | null } }[];
  const ids = [...new Set(payments.flatMap((p) => p.payment_collection?.order?.id ?? []))];
  const rows: CodCashRow[] = [];
  for (let i = 0; i < ids.length; i += READ_AT_ONCE) {
    for (const order of await readOrders(container, ids.slice(i, i + READ_AT_ONCE))) {
      const cash = cashOf(order);
      if (cash) rows.push(cash.row);
    }
  }
  return rows.sort(
    (a, b) => a.delivered_at.localeCompare(b.delivered_at) || a.display_id - b.display_id,
  );
}

/** Reads the order again under its lock and records exactly the amount staff confirmed, once. */
async function receiveOne(
  container: MedusaContainer,
  { order_id, amount }: { order_id: string; amount: number },
  capturedBy: string | null,
): Promise<CodCashResult> {
  let display_id: number | null = null;
  try {
    return await withOrderMetadataLock(container, order_id, async () => {
      const [order] = await readOrders(container, [order_id]);
      display_id = order?.display_id ?? null;
      const answer = (result: CodCashResult["result"]) => ({
        order_id,
        display_id,
        result,
        amount,
      });
      const cash = order && cashOf(order);
      if (!cash) return answer("nothing_open");
      if (!cash.payment) return answer("check");
      if (cash.row.amount !== amount) return answer("changed");
      const { payment } = cash;
      const got = (payment.captures ?? []).reduce((sum, c) => sum + Number(c.amount), 0);
      await capturePaymentWorkflow(container).run({
        input: {
          payment_id: payment.id!,
          amount: Number(payment.amount) - got,
          ...(capturedBy && { captured_by: capturedBy }),
        },
      });
      return answer("recorded");
    });
  } catch (err) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(`[cod-cash] order ${display_id ?? "unknown"} not recorded: ${(err as Error).message}`);
    return { order_id, display_id, result: "failed", amount };
  }
}

/**
 * Records the cash of several orders, one after the other, and one audit entry for all of them
 * (`capture` keeps who and when per order). An order that fails does not stop the others.
 */
export async function receiveCodCash(
  container: MedusaContainer,
  orders: { order_id: string; amount: number }[],
  actor: AuditActor,
): Promise<CodCashResult[]> {
  const results: CodCashResult[] = [];
  for (const order of orders) results.push(await receiveOne(container, order, actor.user_id));
  const recorded = results.filter((r) => r.result === "recorded");
  const failed = results.filter((r) => r.result === "failed");
  if (recorded.length || failed.length) {
    // The money is recorded by now, so a failing log must not turn the answer into an error.
    const total = recorded.reduce((sum, r) => sum + r.amount, 0);
    const stored = await recordAuditWithRetry(container, {
      actor,
      action: "payment.cash_received",
      entity_type: "payment",
      after: {
        total,
        orders: recorded.map((r) => ({ order: r.display_id, amount: r.amount })),
        ...(failed.length && { failed: failed.map((r) => r.display_id ?? r.order_id) }),
      },
    });
    if (stored !== "stored") {
      const numbers = [...recorded, ...failed].map((r) => r.display_id ?? r.order_id).join(", ");
      container
        .resolve(ContainerRegistrationKeys.LOGGER)
        .error(`[cod-cash] audit entry incomplete: total ${total}, orders ${numbers}`);
    }
  }
  return results;
}
