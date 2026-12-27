import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import { assertStockBeforePayment } from "../cart-stock";
import { askGateway } from "./ask-gateway";
import { sessionRef } from "./gateway-provider";
import { GATEWAYS, isGatewayProvider, panelReference } from "./gateways";
import { tellRefundNeeded } from "./refund-needed";
import { ordersWithoutStock } from "./short-order";

/** An order is made within this time, also with a slow gateway. */
const MAKING_MS = 10 * 60 * 1000;

/**
 * The cart is ordered, or its order is being made right now: Medusa marks it before it asks the
 * gateway. Then the stock is short because this cart holds it. An old mark without an order says
 * nothing: staff must hear of that payment.
 */
async function isOrdered(scope: MedusaContainer, collectionId: string) {
  const cart = await cartOf(scope, collectionId);
  if (cart?.order?.id) return true;
  return !!cart?.completed_at && Date.now() - +new Date(cart.completed_at) < MAKING_MS;
}
async function cartOf(scope: MedusaContainer, collectionId: string) {
  const { data } = await scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "payment_collection",
    fields: ["cart.id", "cart.completed_at", "cart.order.id"],
    filters: { id: collectionId },
  });
  return (data[0] as unknown as { cart?: CartState | null } | undefined)?.cart;
}
type CartState = {
  id: string;
  completed_at?: string | Date | null;
  order?: { id: string } | null;
};

/**
 * The cart cannot become an order (too little stock), but the shopper may have paid for it before
 * (issue 1795). Every open payment is looked up at its gateway: a question only, nothing is
 * completed, confirmed or taken. Paid: the answer is true, and staff are told once
 * (`tellRefundNeeded`), however often this is asked, unless the cart can still become the order
 * (`ordersWithoutStock`). No answer: it is in the log, with the reference.
 * True as well, with nothing for staff, when the cart is ordered already (`isOrdered`), also when
 * that happens while the gateway is asked.
 */
export async function paidWithoutOrder(scope: MedusaContainer, collectionId: string) {
  if (await isOrdered(scope, collectionId)) return true;
  const { data } = await scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "payment_session",
    fields: ["id", "provider_id", "status", "created_at", "data"],
    filters: { payment_collection_id: collectionId, status: "pending" as never },
  });
  const logger = scope.resolve(ContainerRegistrationKeys.LOGGER);
  let found = false;
  for (const session of data.filter((s) => isGatewayProvider(s.provider_id))) {
    const { slug } = GATEWAYS.find((g) => g.provider_id === session.provider_id)!;
    const details = (session.data ?? {}) as Record<string, unknown>;
    const reference = panelReference(slug, details);
    /** Not the message: a database error can hold customer data. */
    const failed = (err: unknown) =>
      logger.error(
        `[payments] ${slug}: too little stock for a cart with an open payment, and a check ` +
          `failed (${(err as Error).name}), reference ${reference}: check the merchant panel`,
      );
    let said: Awaited<ReturnType<typeof askGateway>>;
    try {
      said = await askGateway(scope, session);
      if (await isOrdered(scope, collectionId)) return true;
    } catch (err) {
      failed(err);
      continue;
    }
    if (said === "not_paid") continue;
    if (said === "unknown") {
      logger.error(
        `[payments] ${slug}: too little stock for a cart with an open payment that could not be ` +
          `checked, reference ${reference}: check the merchant panel`,
      );
      continue;
    }
    found = true;
    // Completing the cart makes the order, and staff hear from that what is missing (issue 1820).
    if (ordersWithoutStock(slug)) continue;
    // Under the cart's lock, which Medusa holds while it makes an order: never both an order and
    // this entry. The shopper is told that the payment is safe, also when neither is there yet.
    const cart = await cartOf(scope, collectionId);
    if (!cart) continue;
    await scope
      .resolve(Modules.LOCKING)
      .execute(
        cart.id,
        async () => {
          if (await isOrdered(scope, collectionId)) return;
          await tellRefundNeeded({
            gateway: slug,
            ref: sessionRef(session.id),
            reference,
            amount: String(details.amount),
          });
        },
        { timeout: 5 },
      )
      .catch(failed);
  }
  return found;
}

/**
 * For a payment the gateway has just called paid: with too little stock for the order, staff are
 * told (`paidWithoutOrder`). A cart that can still be ordered is left alone, because after that
 * entry it never becomes an order. Never throws: the shopper's answer does not depend on it.
 */
export async function tellIfPaidAndShort(scope: MedusaContainer, collectionId: string) {
  try {
    await assertStockBeforePayment(scope, collectionId).catch(async (err: { code?: unknown }) => {
      if (err.code !== MedusaError.Codes.INSUFFICIENT_INVENTORY) throw err;
      await paidWithoutOrder(scope, collectionId);
    });
  } catch (err) {
    const { type, name } = err as { type?: string; name?: string };
    scope
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(`[payments] stock of a paid cart not checked (${type ?? name ?? "unknown"})`);
  }
}
