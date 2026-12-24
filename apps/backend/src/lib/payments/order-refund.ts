import { container as appContainer } from "@medusajs/framework";
import {
  ChangeActionType,
  ContainerRegistrationKeys,
  Modules,
  OrderChangeType,
} from "@medusajs/framework/utils";
import { actorEmail, recordAuditInTransaction, type AuditActor } from "../audit/record";
import { money } from "./gateways";

// The order's side of a refund (issue 2118). Medusa saves the refund on the payment first and
// then writes the order's entry and credit line in steps of their own, so a stop in between left
// an order that owed the refunded money again. Here these and the log entry are one database
// transaction: a refund is on the order completely or not at all, and `finishRefunds` finds one
// that is not. It never makes a refund: it only writes down one that staff already made.

type Trx = { raw: (sql: string, bindings: unknown[]) => Promise<unknown> };
type Context = { transactionManager: { getTransactionContext: () => Trx } };
/** Medusa's order module, with the shared context its own methods pass on. */
type Orders = {
  baseRepository_: {
    transaction: <T>(fn: (m: Context["transactionManager"]) => Promise<T>) => Promise<T>;
  };
  addOrderTransactions: (data: Record<string, unknown>, context: Context) => Promise<unknown>;
  createOrderChange: (data: Record<string, unknown>, context: Context) => Promise<{ id: string }>;
  confirmOrderChange: (data: { id: string }[], context: Context) => Promise<unknown>;
};

/** A refund on the payment's books that is not on its order's. */
type Unfinished = {
  id: string;
  /** "500.00" */
  amount: string;
  created_by: string | null;
  order_id: string;
  order_status: string;
  currency_code: string;
  collection_id: string;
  reason_label: string | null;
  reason_code: string | null;
};

async function unfinishedRefunds(paymentId: string): Promise<Unfinished[]> {
  const pg = appContainer.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
    raw: (sql: string, bindings: unknown[]) => Promise<{ rows: Unfinished[] }>;
  };
  const { rows } = await pg.raw(
    `select r.id, round(r.amount, 2)::text as amount, r.created_by, o.id as order_id,
            o.status as order_status, p.currency_code, p.payment_collection_id as collection_id,
            rr.label as reason_label, rr.code as reason_code
       from refund r
       join payment p on p.id = r.payment_id
       join order_payment_collection opc
         on opc.payment_collection_id = p.payment_collection_id and opc.deleted_at is null
       join "order" o on o.id = opc.order_id
       left join refund_reason rr on rr.id = r.refund_reason_id
      where r.payment_id = ? and r.deleted_at is null
        and not exists (
              select 1 from order_transaction ot
               where ot.order_id = o.id and ot.reference = 'refund'
                 and (ot.reference_id = r.id
                       -- older cancels wrote their refund under the payment's id
                       or ot.reference_id = r.payment_id and ot.created_at >= r.created_at)
                 and ot.deleted_at is null)
      order by r.created_at, r.id`,
    [paymentId],
  );
  return rows;
}

/** What the order was paid beyond its total, in taka: giving that back leaves nothing to pay. */
async function overpaid(orderId: string): Promise<number> {
  const { data } = await appContainer.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: ["summary.*"],
    filters: { id: orderId },
  });
  const { summary } = data[0] as unknown as { summary?: { pending_difference?: unknown } };
  return Math.max(-Number(money(Number(summary?.pending_difference ?? 0))), 0);
}

/**
 * Puts every refund of this payment that the order's books miss on the order: the entry, the
 * credit line (what the order was not overpaid, as Medusa counts it; a cancelled order owes
 * nothing) and the log entry of the staff member who asked for it now. Returns their amounts.
 * The caller holds the payment's refund lock and the order's lock, and has looked at the refunds
 * with `refundInTheWay`: one still `pending` here was cut off, and only staff send it.
 */
export async function finishRefunds(
  paymentId: string,
  actor: AuditActor,
  /** Left over from an earlier request, not made by this one. */
  leftOver = false,
): Promise<string[]> {
  const refunds = await unfinishedRefunds(paymentId);
  if (!refunds.length) return [];
  const email = await actorEmail(appContainer, actor.user_id);
  const orders = appContainer.resolve(Modules.ORDER) as unknown as Orders;
  if (leftOver) {
    // What Medusa does last with a refund: the stop may have come before it. Harmless twice.
    const payments = appContainer.resolve(Modules.PAYMENT) as unknown as {
      maybeUpdatePaymentCollection_: (id: string) => Promise<void>;
    };
    await payments.maybeUpdatePaymentCollection_(refunds[0]!.collection_id);
  }
  for (const r of refunds) {
    const amount = Number(r.amount);
    const credit =
      r.order_status === "canceled"
        ? 0
        : Number(money(Math.max(amount - (await overpaid(r.order_id)), 0)));
    await orders.baseRepository_.transaction(async (transactionManager) => {
      const context = { transactionManager };
      const trx = transactionManager.getTransactionContext();
      await orders.addOrderTransactions(
        {
          order_id: r.order_id,
          amount: -amount,
          currency_code: r.currency_code,
          reference: "refund",
          reference_id: r.id,
        },
        context,
      );
      if (credit > 0) {
        // The action goes in with the change: added on its own, it reaches the database only at
        // the end of the transaction, and Medusa would confirm the change without it.
        const change = await orders.createOrderChange(
          {
            change_type: OrderChangeType.CREDIT_LINE,
            order_id: r.order_id,
            actions: [
              {
                order_id: r.order_id,
                action: ChangeActionType.CREDIT_LINE_ADD,
                reference: r.reason_label ?? "payment_collection",
                reference_id: r.reason_code ?? r.collection_id,
                amount: credit,
              },
            ],
          },
          context,
        );
        await orders.confirmOrderChange([{ id: change.id }], context);
      }
      if (leftOver) {
        // From now on it counts as just made: pressing once more is a repeat, not a second one.
        await trx.raw(`update refund set status = 'succeeded', updated_at = now() where id = ?`, [
          r.id,
        ]);
      }
      await recordAuditInTransaction(
        trx,
        {
          actor,
          action: "payment.refund",
          entity_type: "payment",
          entity_id: paymentId,
          after: {
            refund_id: r.id,
            amount: r.amount,
            ...(leftOver && { finished: true, refunded_by: r.created_by }),
          },
        },
        email,
      );
    });
  }
  return refunds.map((r) => r.amount);
}
