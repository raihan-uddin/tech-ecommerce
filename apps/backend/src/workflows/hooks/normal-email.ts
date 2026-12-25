import { Modules } from "@medusajs/framework/utils";
import { StepResponse } from "@medusajs/framework/workflows-sdk";
import { createOrderWorkflow, updateCartPromotionsWorkflow } from "@medusajs/medusa/core-flows";
import { normalEmail } from "../../lib/normal-email";

/**
 * A cart keeps its email in small letters (issue 2050). Medusa works out the promotions as part of
 * creating a cart, changing it and giving it to a customer who signs in, so this one hook sees every
 * way an email gets onto a cart: typed, or taken over from the customer's record, which can still
 * have capitals. The returned `email` is the one this same calculation counts with.
 */
updateCartPromotionsWorkflow.hooks.setPromotionContext(async ({ cart }, { container }) => {
  const { id, email } = cart as { id: string; email?: string | null };
  if (!email || email === normalEmail(email)) return new StepResponse({});
  await container.resolve(Modules.CART).updateCarts(id, { email: normalEmail(email) });
  return new StepResponse({ email: normalEmail(email) });
});

/** The same for an order staff make: its email is typed, or read from the customer's record. */
createOrderWorkflow.hooks.orderCreated(async ({ order }, { container }) => {
  if (!order.email || order.email === normalEmail(order.email)) return;
  await container
    .resolve(Modules.ORDER)
    .updateOrders(order.id, { email: normalEmail(order.email) });
});
