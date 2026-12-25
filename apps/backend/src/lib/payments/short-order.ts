import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { notEnoughStock } from "../cart-stock";
import { askGateway, gatewayStatus } from "./ask-gateway";
import { executeMayBeSent } from "./execute-note";
import { GATEWAYS, isGatewayProvider } from "./gateways";

const slugOf = (providerId: string) => GATEWAYS.find((g) => g.provider_id === providerId)?.slug;

/** Its paid cart becomes an order also without stock. Another gateway: not decided yet. */
export const ordersWithoutStock = (slug?: string) => slug === "sslcommerz" || slug === "bkash";

/** The storefront knows this text (its lib/actions/checkout.ts SOLD_OUT): the SDK drops the code. */
export const SOLD_OUT_NOT_CHARGED =
  "Sold out before the payment was confirmed. No money was taken.";

/**
 * There is too little stock for a cart that is becoming an order (issue 1820). Undefined: it
 * becomes one all the same, and staff hear what is missing, because its money is taken, or may be.
 * Else the error that refuses it, without Medusa's internal ids.
 *
 * - Paid later (cash on delivery, showroom): refused.
 * - SSLCOMMERZ takes the money on its own page. Refused only when it says "not paid", with the
 *   answer an unpaid payment always gets; nothing is reserved for it.
 * - bKash takes it when we send "execute", the next step of the checkout. Never sent: refused, and
 *   the shopper is told that no money was taken. Sent: it becomes an order only when bKash says
 *   "paid". For "not paid" and for no answer the payment stays open and the shop asks again.
 * - Any other gateway: refused until somebody has decided when it takes the money.
 */
export async function refuseShortOrder(
  container: MedusaContainer,
  cartId: string,
): Promise<MedusaError | undefined> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "cart",
    fields: [
      "payment_collection.payment_sessions.id",
      "payment_collection.payment_sessions.provider_id",
      "payment_collection.payment_sessions.status",
      "payment_collection.payment_sessions.data",
    ],
    filters: { id: cartId },
  });
  const sessions = (
    (data[0] as unknown as Cart | undefined)?.payment_collection?.payment_sessions ?? []
  ).filter((s): s is Session => !!s && s.status !== "canceled" && s.status !== "error");
  if (!sessions.length || !sessions.every((s) => isGatewayProvider(s.provider_id))) {
    return notEnoughStock();
  }
  for (const session of sessions) {
    const gateway = slugOf(session.provider_id);
    if (!ordersWithoutStock(gateway)) return notEnoughStock();
    if (session.status !== "pending") continue;
    if (gateway === "bkash" && !(await executeMayBeSent(session.id))) {
      return new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        SOLD_OUT_NOT_CHARGED,
        "sold_out_not_charged",
      );
    }
    if (gateway === "bkash") {
      // Going on without a clear "paid" could send a second execute, for what is sold out.
      if ((await askGateway(container, session)) === "paid") continue;
    } else if ((await gatewayStatus(container, session)) !== "pending") {
      // Another amount than ours ("error") too: the checkout refuses it and tells staff.
      continue;
    }
    // Worded as Medusa does for a payment that is not paid: the shop then asks again.
    return new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      `Session: ${session.id} was not authorized with the provider.`,
    );
  }
  return undefined;
}

type Session = {
  id: string;
  provider_id: string;
  status: string;
  data?: Record<string, unknown> | null;
};
type Cart = {
  payment_collection?: { payment_sessions?: (Session | null)[] | null } | null;
};
