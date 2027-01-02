import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { balanceOf, PARCEL_COD_FIELDS } from "./courier-api/booking";
import { money } from "./payments/gateways";

// Paid or not (issue 2522): the money recorded for an order against its total. Medusa counts full
// payment collections instead. After an advance and an edit the first collection stays partly
// captured for good, so the order never became "captured".
// Worked out when an order is read: nothing is stored, captured, refunded or cancelled.

export type PaidOrder = {
  id: string;
  payment_status?: string | null;
  /** Nothing is left to pay. Only on an order with recorded money that is not cancelled. */
  paid?: boolean;
  /** What came in beyond the order's total, in taka; 0 = nothing. On the same orders. */
  paid_too_much?: number;
};

type Stored = { id: string; status: string; canceled_at: unknown };

/** Medusa's statuses of an order with recorded money. */
const RECEIVED = new Set(["captured", "partially_captured", "partially_refunded", "refunded"]);

/** What the balance (what is left to pay; below 0 = too much came in) says about such an order. */
export function paidState(payment_status: string, balance: number) {
  const left = Number(money(balance));
  // Medusa says "captured" only when every collection is full. Its balance can then still miss
  // money that did come in, so this never makes the order unpaid.
  const paid = payment_status === "captured" || left <= 0;
  return {
    paid,
    paid_too_much: Math.max(-left, 0),
    payment_status:
      payment_status === "partially_captured" && left === 0 ? "captured" : payment_status,
  };
}

/** What `balanceOf` reads. Without the order's `total`: with it Medusa works the balance out anew. */
const BALANCE_FIELDS = PARCEL_COD_FIELDS.filter(
  (f) => !/^(fulfillments|payment_collections)\./.test(f),
);

/** Puts `paid`, `paid_too_much` and the right `payment_status` on orders that Medusa read. */
export async function addPaid(container: MedusaContainer, orders: PaidOrder[]): Promise<void> {
  const received = orders.filter((o) => RECEIVED.has(o.payment_status ?? ""));
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const read = async (fields: string[], from: PaidOrder[]) => {
    if (!from.length) return [];
    const filters = { id: from.map((o) => o.id) };
    const { data } = await query.graph({ entity: "order", fields, filters });
    return data as unknown as (Stored & Parameters<typeof balanceOf>[0])[];
  };
  const balance = new Map(
    (await read(["id", "status", "canceled_at", "summary.*"], received))
      // An archived order can be a cancelled one.
      .filter((o) => o.status !== "canceled" && !o.canceled_at)
      .map((o) => [o.id, Number(o.summary?.pending_difference ?? NaN)]),
  );
  // An exchange on its way: the customer does not owe what comes back.
  const owing = received.filter((o) => o.payment_status !== "captured" && balance.get(o.id)! > 0);
  for (const o of await read(BALANCE_FIELDS, owing)) {
    // Too much only once the old product is here.
    balance.set(o.id, Math.max(balanceOf(o), 0));
  }
  for (const o of received) {
    const left = balance.get(o.id) ?? NaN;
    if (!Number.isNaN(left)) Object.assign(o, paidState(o.payment_status!, left));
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
