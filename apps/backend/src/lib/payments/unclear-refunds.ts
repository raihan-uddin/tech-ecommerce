import { container as appContainer } from "@medusajs/framework";
import type { AuditActor } from "../audit/record";
import { openOrderChange } from "../order-return";
import { dropUnfinished, markRefund, openRefundsOf, type OpenRefund } from "./gateway-refunds";
import { GATEWAYS, panelReference } from "./gateways";
import {
  auditPayment,
  paymentNow,
  recordRefund,
  referenceUsed,
  withPayment,
  type RefundSentResult,
} from "./unsettled-payments";

// A refund the gateway never confirmed (issue 518). Nothing else of its payment is refunded until
// staff have looked in the merchant panel and say here what they found. Neither answer sends
// anything: "it was sent" records it, "it was not sent" lets staff make a new refund.

export type UnclearRefund = {
  id: string;
  payment_id: string;
  gateway: string;
  /** What the gateway's merchant panel shows for the payment. */
  reference: string;
  amount: number;
  asked_at: string;
  order: { id: string; display_id: number } | null;
};

const gatewayOf = (r: OpenRefund) => GATEWAYS.find((g) => g.provider_id === r.provider_id)!;

export const unclearRefunds = async (): Promise<UnclearRefund[]> =>
  (await openRefundsOf()).map((r) => ({
    id: r.id,
    payment_id: r.payment_id,
    gateway: gatewayOf(r).name,
    reference: panelReference(gatewayOf(r).slug, r.data ?? {}),
    amount: Number(r.amount),
    asked_at: new Date(r.asked_at).toISOString(),
    order: r.order_id ? { id: r.order_id, display_id: Number(r.display_id) } : null,
  }));

export type UnclearAnswer = { sent: true; reference: string } | { sent: false; note: string };

/**
 * Staff's answer about the unclear refund `refundId` of `paymentId`. `gone`: it is not unclear
 * (any more), so somebody answered it, or the shop found it at the gateway.
 */
export async function answerUnclearRefund(
  paymentId: string,
  refundId: string,
  answer: UnclearAnswer,
  actor: AuditActor,
): Promise<RefundSentResult> {
  const result = await withPayment(
    paymentId,
    async (row): Promise<RefundSentResult> => {
      const open = (await openRefundsOf(paymentId)).find((r) => r.id === refundId);
      if (!open) return "gone";
      // The server stopped while it was sent: Medusa still counts it as refunded. It stays unclear.
      if (open.live) await dropUnfinished(open);
      if (!answer.sent) {
        await markRefund(open.id, {
          ...open.gateway,
          state: "not_sent",
          detail: "staff looked in the merchant panel: it was not sent",
          answered_at: new Date().toISOString(),
        });
        await auditPayment("payment.refund_not_sent", row, actor, {
          amount: open.amount,
          note: answer.note,
        });
        return "recorded";
      }
      if (await referenceUsed(paymentId, answer.reference)) return "repeated";
      // Medusa cannot write the refund's credit line while a return or change is open.
      if (row.order_id && (await openOrderChange(appContainer, row.order_id))) {
        return "order_change_open";
      }
      const payment = open.live ? await paymentNow(paymentId) : row;
      if (Number(open.amount) > Number(payment.held)) return "too_much";
      const recorded = await recordRefund(payment, Number(open.amount), answer.reference, actor);
      await markRefund(open.id, {
        ...open.gateway,
        state: "settled",
        detail: `recorded as ${recorded.id}`,
      });
      return "recorded";
    },
    { now: true, settled: true },
  );
  return result ?? "gone";
}
