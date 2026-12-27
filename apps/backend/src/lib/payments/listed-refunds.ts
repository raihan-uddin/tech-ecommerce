import { container as appContainer } from "@medusajs/framework";
import { Modules } from "@medusajs/framework/utils";
import { bkashConfig, refundStatus } from "./bkash";
import { gatewayConfig } from "./gateway-config";
import { GATEWAYS, GatewayError, sameAmount } from "./gateways";

/**
 * Whether the gateway itself lists a refund of this amount with this reference for the payment
 * (issue 518): a typing mistake is then seen before staff record it. Only a question, nothing is ever sent.
 * Null when it cannot be asked or cannot say; only bKash has such a list.
 */
export async function refundListed(
  paymentId: string,
  reference: string,
  amount: string,
): Promise<boolean | null> {
  const [payment] = await appContainer
    .resolve(Modules.PAYMENT)
    .listPayments({ id: paymentId }, { select: ["id", "provider_id", "data"], take: 1 });
  const { payment_id, trx_id } = payment?.data ?? {};
  const slug = GATEWAYS.find((g) => g.provider_id === payment?.provider_id)?.slug;
  if (slug !== "bkash" || typeof payment_id !== "string" || typeof trx_id !== "string") return null;
  const cfg = await gatewayConfig(slug);
  if (!cfg) return null;
  try {
    const listed = await refundStatus(bkashConfig(cfg), payment_id, trx_id);
    return listed.some(
      (r) =>
        r.refund_trx_id.toLowerCase() === reference.toLowerCase() && sameAmount(r.amount, amount),
    );
  } catch (err) {
    if (err instanceof GatewayError) return null;
    throw err;
  }
}
