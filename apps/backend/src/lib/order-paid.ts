import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { GIVEN_UP } from "./cash-payment";
import { balanceOf, PARCEL_COD_FIELDS } from "./courier-api/booking";
import { money } from "./payments/gateways";
import { CREDIT_REFERENCE } from "./replacement-return";
import { ARRIVED_REFERENCE } from "./return-arrived";

// Paid or not (issue 2522): the money recorded for an order against its total. Medusa counts full
// payment collections instead. After an advance and an edit the first collection stays partly
// captured for good, so the order never became "captured".
// Worked out when an order is read: nothing is stored, captured, refunded or cancelled.

export type PaidOrder = {
  id: string;
  payment_status?: string | null;
  /** Nothing is left to pay and the shop holds money. Like the next, only when money came in. */
  paid?: boolean;
  /** What the shop holds beyond what the order costs, in taka; 0 = nothing. */
  paid_too_much?: number;
  /** Money came in and all of it went back. */
  all_refunded?: boolean;
};

type Stored = { id: string; status: string; canceled_at: unknown };

/** Medusa's statuses of an order with recorded money. */
const RECEIVED = new Set(["captured", "partially_captured", "partially_refunded", "refunded"]);

/** What the balance (what is left to pay; below 0 = too much came in) says about such an order. */
export function paidState(
  payment_status: string,
  balance: number,
  /** Of an order with refunds or too much money: what the shop holds, and the refunds' credit lines. */
  { held = Infinity, credited = 0 } = {},
) {
  const left = Number(money(balance));
  const all_refunded = held <= 0;
  // Medusa says "captured" only when every collection is full. Its balance can then still miss
  // money that did come in, so this never makes the order unpaid.
  const paid = !all_refunded && (payment_status === "captured" || left <= 0);
  return {
    paid,
    // A refund of more than the extra takes the rest off the order's total (creditFor in
    // lib/payments/order-refund.ts). When the product then comes back, its price goes off again.
    paid_too_much: Math.max(Math.min(Number(money(-left - credited)), held), 0),
    all_refunded,
    // Also with too much money: nobody may ask for the rest.
    payment_status: payment_status === "partially_captured" && paid ? "captured" : payment_status,
  };
}

/**
 * What `balanceOf` reads, the payments and the credit lines. Without the order's `total`: with it
 * Medusa works the balance out anew.
 */
const DETAIL_FIELDS = [
  ...PARCEL_COD_FIELDS.filter(
    (f) => !/^(fulfillments|payment_collections\.payment_sessions)\./.test(f),
  ),
  "payment_collections.payments.refunds.status",
  "credit_lines.amount",
  "credit_lines.reference",
  "credit_lines.reference_id",
  "returns.id",
];

type Amount = { amount: unknown };
type PaymentRow = {
  captured_at?: unknown;
  canceled_at?: unknown;
  captures?: Amount[];
  refunds?: (Amount & { status?: string | null })[];
};
type Detail = Parameters<typeof balanceOf>[0] & {
  payment_collections?: { payments?: PaymentRow[] }[];
  credit_lines?: CreditLine[];
};
type CreditLine = Amount & { reference?: string | null; reference_id?: string | null };

const sum = (rows: Amount[]) => rows.reduce((n, r) => n + Number(r.amount), 0);

/**
 * The credit lines that refunds wrote (creditFor). Their reference is the refund reason's label, any
 * text, so this leaves out the others: our own, known by what they name too (a return, or the staff
 * member who gave up the delivery charge), and those below 0, which add to what the order costs, like
 * the store credit of Medusa's own refund form.
 * Limit: after a refund without a return, a product that is added, paid and taken off again is not
 * shown as too much up to that refund. The order's books do not say what a refund was for.
 */
function refundCredits({ credit_lines, returns }: Pick<Detail, "credit_lines" | "returns">) {
  const returnIds = new Set<unknown>(((returns ?? []) as { id?: string }[]).map((r) => r.id));
  const ours = (c: CreditLine) =>
    c.reference === GIVEN_UP
      ? !c.reference_id || c.reference_id.startsWith("user_")
      : [CREDIT_REFERENCE, ARRIVED_REFERENCE].includes(c.reference ?? "") &&
        returnIds.has(c.reference_id);
  return (credit_lines ?? []).filter((c) => Number(c.amount) > 0 && !ours(c));
}

export function moneyOf(order: Pick<Detail, "payment_collections" | "credit_lines" | "returns">) {
  const payments = (order.payment_collections ?? []).flatMap((c) => c.payments ?? []);
  const refunded = sum(
    payments.flatMap((p) => (p.refunds ?? []).filter((r) => r.status !== "failed")),
  );
  return {
    held: Number(money(sum(payments.flatMap((p) => p.captures ?? [])) - refunded)),
    credited: Math.min(sum(refundCredits(order)), refunded),
    /** The courier or the customer still has money of this order. */
    open: payments.some((p) => !p.captured_at && !p.canceled_at),
  };
}

/** Puts `paid`, `paid_too_much` and the right `payment_status` on orders that Medusa read. */
export async function addPaid(container: MedusaContainer, orders: PaidOrder[]): Promise<void> {
  const received = orders.filter((o) => RECEIVED.has(o.payment_status ?? ""));
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const read = async (fields: string[], from: PaidOrder[]) => {
    if (!from.length) return [];
    const filters = { id: from.map((o) => o.id) };
    const { data } = await query.graph({ entity: "order", fields, filters });
    return data as unknown as (Stored & Detail)[];
  };
  const balance = new Map(
    (await read(["id", "status", "canceled_at", "summary.*"], received))
      // An archived order can be a cancelled one.
      .filter((o) => o.status !== "canceled" && !o.canceled_at)
      .map((o) => [o.id, Number(o.summary?.pending_difference ?? NaN)]),
  );
  // The rest needs no second look: nothing was refunded and nothing is left or too much.
  const look = received.filter(
    (o) => o.payment_status!.endsWith("refunded") || (balance.get(o.id) ?? 0) !== 0,
  );
  const details = new Map((await read(DETAIL_FIELDS, look)).map((o) => [o.id, o]));
  for (const o of received) {
    const detail = details.get(o.id);
    const has = detail && moneyOf(detail);
    let left = balance.get(o.id) ?? NaN;
    if (Number.isNaN(left)) {
      if (has && has.held <= 0) Object.assign(o, { paid: false, all_refunded: true });
      continue;
    }
    // An exchange or a claim on its way: the customer does not owe what comes back. Too much only
    // once it is here.
    if (left > 0 && has && !has.open) left = Math.max(balanceOf(detail), 0);
    Object.assign(o, paidState(o.payment_status!, left, has));
  }
}

/** Middleware of GET /admin/orders and /admin/orders/:id: `addPaid` on what Medusa answers. */
export function showPaid(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    const { orders, order } = (body ?? {}) as { orders?: PaidOrder[]; order?: PaidOrder };
    const all = Array.isArray(orders) ? orders : order ? [order] : [];
    if (res.statusCode !== 200 || !all.length) return json(body);
    addPaid(req.scope, all)
      .catch((error) =>
        // Medusa's own status is better than no answer.
        req.scope
          .resolve(ContainerRegistrationKeys.LOGGER)
          .error("Could not read what is left to pay of the orders", error as Error),
      )
      .then(() => json(body))
      .catch(next);
    return res;
  };
  next();
}
