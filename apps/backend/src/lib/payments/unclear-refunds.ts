import { container as appContainer } from "@medusajs/framework";
import type { AuditActor } from "../audit/record";
import { openOrderChange } from "../order-return";
import { dropUnfinished, markRefund, openRefundsOf, type OpenRefund } from "./gateway-refunds";
import { GATEWAYS, panelReference } from "./gateways";
import { refundListed } from "./listed-refunds";
import {
  auditPayment,
  inTransaction,
  paymentNow,
  recordRefund,
  referenceUsed,
  staffOf,
  withPayment,
  type RefundSentResult,
} from "./unsettled-payments";

// A refund the gateway never confirmed (issue 518). Nothing else of its payment is refunded until
// staff have looked in the merchant panel and say here what they found. Neither answer sends
// anything: "it was sent" records it, "it was not sent" lets staff make a new refund.
// One the gateway did confirm and the shop could not save is closed here too: it can only be recorded.

export type UnclearRefund = {
  id: string;
  payment_id: string;
  gateway: string;
  /** What the gateway's merchant panel shows for the payment. */
  reference: string;
  amount: number;
  asked_at: string;
  /** The gateway's own reference when it confirmed the refund; null while the outcome is unknown. */
  refund_reference: string | null;
  order: { id: string; display_id: number } | null;
};

const sentReference = ({ gateway: g }: OpenRefund) =>
  g.state === "sent" ? String(g.refund_trx_id ?? g.refund_ref_id ?? g.request_id) : null;
const gatewayOf = (r: OpenRefund) => GATEWAYS.find((g) => g.provider_id === r.provider_id)!;

export const unclearRefunds = async (): Promise<UnclearRefund[]> =>
  (await openRefundsOf()).map((r) => ({
    id: r.id,
    payment_id: r.payment_id,
    gateway: gatewayOf(r).name,
    reference: panelReference(gatewayOf(r).slug, r.data ?? {}),
    amount: Number(r.amount),
    asked_at: new Date(r.asked_at).toISOString(),
    refund_reference: sentReference(r),
    order: r.order_id ? { id: r.order_id, display_id: Number(r.display_id) } : null,
  }));

export type UnclearAnswer =
  { sent: true; reference: string; unlisted?: boolean } | { sent: false; note: string };

/**
 * Staff's answer about the unclear refund `refundId` of `paymentId`. `gone`: it is not unclear
 * (any more), so somebody answered it, or the shop found it at the gateway. `not_listed`: the
 * gateway does not list the refund with the reference staff typed; `unlisted` records it anyway.
 */
export async function answerUnclearRefund(
  paymentId: string,
  refundId: string,
  answer: UnclearAnswer,
  actor: AuditActor,
): Promise<RefundSentResult> {
  if (answer.sent && !answer.unlisted) {
    const open = (await openRefundsOf(paymentId)).find((r) => r.id === refundId);
    // The gateway's own reference is used as it is: nothing typed counts.
    if (open && !sentReference(open)) {
      const listed = await refundListed(paymentId, answer.reference, open.amount);
      if (listed === false) return "not_listed";
    }
  }
  const result = await withPayment(
    paymentId,
    async (row): Promise<RefundSentResult> => {
      const open = (await openRefundsOf(paymentId)).find((r) => r.id === refundId);
      if (!open) return "gone";
      const known = sentReference(open);
      if (known && !answer.sent) return "already_sent";
      // The server stopped while it was sent: Medusa still counts it as refunded. It stays unclear.
      if (open.live) await dropUnfinished(open);
      if (!answer.sent) {
        const staff = await staffOf(actor);
        const { note } = answer;
        await inTransaction(async (trx) => {
          await markRefund(
            open.id,
            {
              ...open.gateway,
              state: "not_sent",
              detail: "staff looked in the merchant panel: it was not sent",
              answered_at: new Date().toISOString(),
            },
            trx,
          );
          await auditPayment(trx, "payment.refund_not_sent", row, staff, {
            amount: open.amount,
            note,
          });
        });
        return "recorded";
      }
      const reference = known ?? answer.reference;
      if (await referenceUsed(paymentId, reference)) return "repeated";
      // Medusa cannot write the refund's credit line while a return or change is open.
      if (row.order_id && (await openOrderChange(appContainer, row.order_id))) {
        return "order_change_open";
      }
      const payment = open.live ? await paymentNow(paymentId) : row;
      if (Number(open.amount) > Number(payment.held)) return "too_much";
      await recordRefund(
        payment,
        Number(open.amount),
        reference,
        actor,
        known ? "payment.refund_recorded" : undefined,
        async (trx, recordedId) => {
          // The gateway's note moves to the refund that counts.
          if (known) await markRefund(recordedId, open.gateway, trx);
          await markRefund(
            open.id,
            { ...open.gateway, state: "settled", detail: `recorded as ${recordedId}` },
            trx,
          );
        },
      );
      return "recorded";
    },
    { now: true, settled: true },
  );
  return result ?? "gone";
}
