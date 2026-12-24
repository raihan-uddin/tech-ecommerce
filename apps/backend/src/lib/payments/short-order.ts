import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { askGateway } from "./ask-gateway";
import { executeMayBeSent } from "./execute-note";
import { GATEWAYS, isGatewayProvider } from "./gateways";

const BKASH = GATEWAYS.find((g) => g.slug === "bkash")!.provider_id;

/**
 * There is too little stock for a cart that is becoming an order (issue 1820). True: it becomes one
 * all the same, and staff hear what is missing, because its money is taken, or may be. False: no
 * money is taken yet, so the order is refused before it is.
 *
 * - Paid later (cash on delivery, showroom): never.
 * - SSLCOMMERZ takes the money on its own page, and the order is made only when it says "paid"
 *   (`authorizePayment`): always. An unpaid one ends there, as with enough stock.
 * - bKash takes it when we send "execute", the next step of the checkout. Paid: yes. Not paid: no.
 *   No answer: yes, unless we know that no execute was ever sent.
 */
export async function shortOrderAllowed(
  container: MedusaContainer,
  cartId: string,
): Promise<boolean> {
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
  if (!sessions.length || !sessions.every((s) => isGatewayProvider(s.provider_id))) return false;
  for (const session of sessions) {
    if (session.provider_id !== BKASH || session.status !== "pending") continue;
    const said = await askGateway(container, session);
    if (said === "not_paid") return false;
    if (said === "unknown" && !(await executeMayBeSent(session.id))) return false;
  }
  return true;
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
