import {
  addToCartWorkflow,
  createCartWorkflow,
  updateLineItemInCartWorkflow,
} from "@medusajs/medusa/core-flows";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, isPresent, MedusaError } from "@medusajs/framework/utils";
import { packageOf } from "../../lib/builder/cart-package";
import { assertNotCallForPrice } from "../../lib/call-for-price";
import { assertCartStock } from "../../lib/cart-stock";
import { paymentFeeOf } from "../../lib/settings/schemas";
import { assertSaleQuantities, type SaleLine } from "../../lib/sale-unit";

// Call for price is enforced on the server (#719): such a variant can never be put in a cart
// (new cart, add, quantity change), even if it still has a cash price. Completing a cart is
// checked in payment-matches-shipping.ts (a workflow hook takes one handler).
//
// The same handlers refuse a quantity that breaks the variant's sale unit (issue 840): a metre
// line below the minimum or off the step, a piece line that is not a whole number.
//
// And they add up a product that is on several lines before the cart takes more of it (issue
// 1775, lib/cart-stock.ts). Lowering or removing a line is always allowed.

type CartLine = {
  id: string;
  variant_id: string | null;
  quantity: unknown;
  metadata?: Record<string, unknown> | null;
  is_custom_price?: boolean | null;
};

async function cartLines(container: MedusaContainer, cartId: string): Promise<CartLine[]> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "cart",
    fields: [
      "items.id",
      "items.variant_id",
      "items.quantity",
      "items.metadata",
      "items.is_custom_price",
    ],
    filters: { id: cartId },
  });
  return (data[0] as { items?: CartLine[] } | undefined)?.items ?? [];
}

const channelOf = (cart: unknown) =>
  (cart as { sales_channel_id?: string | null } | undefined)?.sales_channel_id;

// Items can also come in with the cart itself (POST /store/carts {items}).
createCartWorkflow.hooks.validate(async ({ input, cart }, { container }) => {
  const items = (input as { items?: SaleLine[] }).items ?? [];
  await assertNotCallForPrice(
    container,
    items.map((i) => i.variant_id),
  );
  await assertSaleQuantities(container, items);
  await assertCartStock(container, channelOf(cart), items);
});

addToCartWorkflow.hooks.validate(async ({ input, cart }, { container }) => {
  const items = input.items ?? [];
  await assertNotCallForPrice(
    container,
    items.map((i) => i.variant_id),
  );
  // Medusa adds a plain item (no metadata, no custom price) to the plain line the cart already
  // has for the variant, so that line's new quantity is judged: 3 m more on a 5 m line is fine.
  // Any other item becomes, or joins, a line of its own and is judged alone. Completing the cart
  // checks every line once more.
  const existing = await cartLines(container, input.cart_id);
  const plain = (x: { metadata?: unknown; is_custom_price?: unknown }) =>
    !isPresent(x.metadata) && !x.is_custom_price;
  const totals = new Map<string, number>();
  const alone: SaleLine[] = [];
  for (const item of items) {
    if (!item.variant_id) continue;
    if (!plain(item)) {
      alone.push(item);
      continue;
    }
    const before =
      totals.get(item.variant_id) ??
      Number(existing.find((l) => l.variant_id === item.variant_id && plain(l))?.quantity ?? 0);
    totals.set(item.variant_id, before + Number(item.quantity ?? 1));
  }
  await assertSaleQuantities(container, [
    ...alone,
    ...[...totals].map(([variant_id, quantity]) => ({ variant_id, quantity })),
  ]);
  // "Edit in builder" adds the new package before it removes the one it replaces.
  const replaced = (input.additional_data as { replaces_package?: string } | undefined)
    ?.replaces_package;
  const kept = existing.filter((l) => !replaced || packageOf(l)?.id !== replaced);
  await assertCartStock(container, channelOf(cart), [...kept, ...items], { changed: items });
});

updateLineItemInCartWorkflow.hooks.validate(async ({ input, cart }, { container }) => {
  const items = await cartLines(container, (cart as { id: string }).id);
  // The online-payment fee line (issue 494) is the server's: a shopper cannot change its
  // quantity or metadata. Removing it is allowed (the next payment puts it back).
  if (paymentFeeOf(items.find((i) => i.id === input.item_id))) {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "The payment fee cannot be changed.");
  }
  const line = items.find((i) => i.id === input.item_id);
  const variantId = line?.variant_id;
  await assertNotCallForPrice(container, [variantId]);
  // Quantity 0 removes the line, which is always allowed.
  const quantity = input.update?.quantity;
  if (quantity !== undefined && Number(quantity) !== 0) {
    await assertSaleQuantities(container, [{ variant_id: variantId, quantity }]);
    if (line && Number(quantity) > Number(line.quantity)) {
      const after = items.map((i) => (i === line ? { ...i, quantity } : i));
      await assertCartStock(container, channelOf(cart), after, { changed: [line] });
    }
  }
});
