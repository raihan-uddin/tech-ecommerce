import {
  addToCartWorkflow,
  createCartWorkflow,
  updateLineItemInCartWorkflow,
} from "@medusajs/medusa/core-flows";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { assertNotCallForPrice } from "../../lib/call-for-price";

// Call for price is enforced on the server (#719): such a variant can never be put in a cart
// (new cart, add, quantity change), even if it still has a cash price. Completing a cart is
// checked in payment-matches-shipping.ts (a workflow hook takes one handler).

// Items can also come in with the cart itself (POST /store/carts {items}).
createCartWorkflow.hooks.validate(async ({ input }, { container }) => {
  const items = (input as { items?: { variant_id?: string | null }[] }).items ?? [];
  await assertNotCallForPrice(
    container,
    items.map((i) => i.variant_id),
  );
});

addToCartWorkflow.hooks.validate(async ({ input }, { container }) => {
  await assertNotCallForPrice(
    container,
    (input.items ?? []).map((i) => i.variant_id),
  );
});

updateLineItemInCartWorkflow.hooks.validate(async ({ input, cart }, { container }) => {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "cart",
    fields: ["items.id", "items.variant_id"],
    filters: { id: (cart as { id: string }).id },
  });
  const items = (data[0] as { items?: { id: string; variant_id: string | null }[] } | undefined)
    ?.items;
  await assertNotCallForPrice(container, [items?.find((i) => i.id === input.item_id)?.variant_id]);
});
