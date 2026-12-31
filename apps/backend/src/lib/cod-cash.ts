import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { recordAuditWithRetry, type AuditActor } from "./audit/record";
import { bookCaptures, captureCash } from "./capture-cash";
import type { GivenUp, PaidLess } from "./cash-payment";
import {
  balanceOf,
  deliveredCod,
  PARCEL_COD_FIELDS,
  parcelOf,
  type FulfilmentRow,
  type OrderRow,
} from "./courier-api/booking";
import { courierName, isOwnDelivery } from "./couriers";
import { cameLater, recordedCash } from "./late-cash";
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

/** Staff said that the customer paid less (issue 1845): stays visible, as money may be missing. */
export type PaidLessRow = Omit<CodCashRow, "amount"> & {
  /** What the parcel left the shop to collect. */
  to_collect: number;
  /** What the customer paid, as staff said; 0 = nothing. */
  paid: number;
  /** The delivery charge that the Owner gave up, and why (issue 1942). */
  given_up: GivenUp | null;
  /** What came in after that (issue 1965). */
  late: number;
  /** It did after the charge was given up, so the customer has paid too much: the Owner decides. */
  overpaid: boolean;
  /** All the cash recorded on the order: sent back with later money (issue 1965). */
  recorded: number;
  /** The closed payment: which row later money belongs to. */
  payment_id: string;
  recorded_at: string;
  /** Email of the staff member; null when that account is gone. */
  recorded_by: string | null;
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
>[number] & { payment_session?: { metadata?: { paid_less?: PaidLess } | null } | null };

const FIELDS = [
  ...PARCEL_COD_FIELDS,
  "display_id",
  "fulfillments.labels.tracking_number",
  "payment_collections.payments.id",
  "payment_collections.payments.payment_session.metadata",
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

const paymentsOf = (order: OrderRow): CodPayment[] =>
  (order.payment_collections ?? [])
    .flatMap((c) => c.payments ?? [])
    .filter((p) => p.provider_id === COD_PROVIDER);

function rowOf(order: OrderRow, parcel: FulfilmentRow): Omit<CodCashRow, "amount"> {
  const own_delivery = isOwnDelivery(parcel.metadata?.courier);
  const carriedBy = parcel.metadata?.carried_by;
  return {
    order_id: order.id,
    display_id: order.display_id,
    delivered_at: new Date(parcel.delivered_at as string | Date).toISOString(),
    courier: courierName(parcel.metadata?.courier),
    own_delivery,
    carried_by: own_delivery && typeof carriedBy === "string" ? carriedBy.trim() || null : null,
    tracking_number: parcel.labels?.find((l) => l.tracking_number)?.tracking_number ?? null,
    parcels: parcelOf(order, parcel).count,
  };
}

/** The order's cash to record: its row, and the one payment it goes on. null = nothing to record. */
function cashOf(order: OrderRow): { row: CodCashRow; payment?: CodPayment } | null {
  const cash = deliveredCod(order);
  if (!cash) return null;
  const { parcel, amount } = cash;
  const open = paymentsOf(order).filter((p) => !p.captured_at && !p.canceled_at);
  // More than one open payment (rare): recorded one by one on the order page.
  const payment = amount !== null && open.length === 1 ? open[0] : undefined;
  return { row: { ...rowOf(order, parcel), amount: payment ? amount : null }, payment };
}

/** Each time staff said that this order's customer paid less than was to be collected. */
function paidLessOf(order: OrderRow): { row: PaidLessRow; by: string | null }[] {
  const parcel = order.fulfillments?.find((f) => f.delivered_at && !f.canceled_at);
  if (!parcel) return [];
  const payments = paymentsOf(order);
  return payments
    .filter((p) => p.canceled_at)
    .flatMap((p) => {
      const note = p.payment_session?.metadata?.paid_less;
      if (!note) return [];
      const { at, by, to_collect, paid, given_up = null } = note;
      const late = cameLater(payments, p.id!);
      const recorded = recordedCash(
        (order.payment_collections ?? []).flatMap((c) => c.payments ?? []),
      );
      const overpaid = !!given_up && late > 0 && Math.round(balanceOf(order)) < 0;
      const amounts = { to_collect, paid, late, overpaid, recorded, given_up, payment_id: p.id! };
      return {
        row: { ...rowOf(order, parcel), ...amounts, recorded_at: at, recorded_by: null },
        by,
      };
    });
}

/**
 * `orders`: every order whose delivered parcel's cash is not recorded, oldest delivery first.
 * `paid_less`: orders whose customer paid less, as staff said, the newest first.
 */
export async function codCash(
  container: MedusaContainer,
): Promise<{ orders: CodCashRow[]; paid_less: PaidLessRow[] }> {
  // From the payments not captured: every such order, however old, and none that is already paid.
  // Cancelled ones too: an order edit cancels the payment, and the cash is still to be recorded.
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "payment",
    fields: ["payment_collection.order.id"],
    filters: { provider_id: COD_PROVIDER, captured_at: null },
  });
  const payments = data as unknown as { payment_collection?: { order?: { id: string } | null } }[];
  const ids = [...new Set(payments.flatMap((p) => p.payment_collection?.order?.id ?? []))];
  const orders: CodCashRow[] = [];
  const less: ReturnType<typeof paidLessOf> = [];
  for (let i = 0; i < ids.length; i += READ_AT_ONCE) {
    for (const order of await readOrders(container, ids.slice(i, i + READ_AT_ONCE))) {
      const cash = cashOf(order);
      if (cash) orders.push(cash.row);
      less.push(...paidLessOf(order));
    }
  }
  const staff = [...new Set(less.flatMap((n) => n.by ?? []))];
  const users = staff.length
    ? await container
        .resolve(Modules.USER)
        .listUsers({ id: staff }, { select: ["id", "email"], take: staff.length })
    : [];
  const email = new Map(users.map((u) => [u.id, u.email]));
  return {
    orders: orders.sort(
      (a, b) => a.delivered_at.localeCompare(b.delivered_at) || a.display_id - b.display_id,
    ),
    paid_less: less
      .map(({ row, by }) => ({ ...row, recorded_by: (by && email.get(by)) || null }))
      .sort((a, b) => b.recorded_at.localeCompare(a.recorded_at)),
  };
}

/** Reads the order again under its lock and records exactly the amount staff confirmed, once. */
async function receiveOne(
  container: MedusaContainer,
  { order_id, amount }: { order_id: string; amount: number },
  actor: AuditActor,
): Promise<CodCashResult> {
  let display_id: number | null = null;
  try {
    return await withOrderMetadataLock(container, order_id, async () => {
      const { unclear } = await bookCaptures(container, order_id, actor);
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
      if (!cash.payment || unclear) return answer("check");
      if (cash.row.amount !== amount) return answer("changed");
      const { payment } = cash;
      const got = (payment.captures ?? []).reduce((sum, c) => sum + Number(c.amount), 0);
      const money = { payment_id: payment.id!, amount: Number(payment.amount) - got };
      await captureCash(container, order_id, money, actor);
      return answer("recorded");
    });
  } catch (err) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(`[cod-cash] order ${display_id ?? "unknown"} not recorded: ${(err as Error).message}`);
    return { order_id, display_id, result: "failed", amount };
  }
}

/** What staff counted for the confirmed orders, and why it is more or less than their total. */
export type CashInHand = { in_hand: number; reason?: string };
export const expectedCash = (orders: { amount: number }[]) =>
  orders.reduce((sum, o) => sum + o.amount, 0);

/**
 * Records the cash of several orders, one after the other, and one audit entry for all of them
 * (`capture` keeps who and when per order). An order that fails does not stop the others. `cash`: what
 * staff counted, kept in that entry with the difference to the confirmed orders, why, and which of
 * them were not recorded (issue 2088); the orders are recorded in full all the same.
 */
export async function receiveCodCash(
  container: MedusaContainer,
  orders: { order_id: string; amount: number }[],
  actor: AuditActor,
  cash?: CashInHand,
): Promise<CodCashResult[]> {
  const results: CodCashResult[] = [];
  for (const order of orders) results.push(await receiveOne(container, order, actor));
  const recorded = results.filter((r) => r.result === "recorded");
  const failed = results.filter((r) => r.result === "failed");
  const skipped = results.filter((r) => !recorded.includes(r) && !failed.includes(r));
  const numbers = (list: CodCashResult[]) => list.map((r) => r.display_id ?? r.order_id);
  if (recorded.length || failed.length) {
    // The money is recorded by now, so a failing log must not turn the answer into an error.
    const total = recorded.reduce((sum, r) => sum + r.amount, 0);
    const expected = expectedCash(orders);
    const stored = await recordAuditWithRetry(container, {
      actor,
      action: "payment.cash_received",
      entity_type: "payment",
      after: {
        total,
        ...(cash
          ? {
              expected,
              in_hand: cash.in_hand,
              difference: cash.in_hand - expected,
              ...(cash.reason && { reason: cash.reason }),
              ...(skipped.length && { not_recorded: numbers(skipped) }),
            }
          : { in_hand: "not counted" }),
        orders: recorded.map((r) => ({ order: r.display_id, amount: r.amount })),
        ...(failed.length && { failed: numbers(failed) }),
      },
    });
    if (stored !== "stored") {
      // Without the reason: staff typed it, and it may name someone.
      const counted = cash
        ? `cash in hand ${cash.in_hand}, difference ${cash.in_hand - expected}`
        : "cash in hand not counted";
      container
        .resolve(ContainerRegistrationKeys.LOGGER)
        .error(
          `[cod-cash] audit entry incomplete: total ${total}, ${counted}, ` +
            `orders ${numbers([...recorded, ...failed]).join(", ")}`,
        );
    }
  }
  return results;
}
