import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { packageOf } from "./builder/cart-package";
import { stockShortages, type StockLine } from "./cart-stock";
import { getStockState } from "./stock-state";

/** One cart line that cannot be ordered as it is, for the cart page. */
export type LineIssue = {
  id: string;
  state: "out" | "short";
  /** How many there are, and how many this line can have; only while the shop shows a count. */
  left?: number;
  max?: number;
  /** What else in the cart takes from the same stock: a builder package, or another product. */
  shared?: "package" | "cart";
};

/**
 * Which lines of a cart there is too little stock for (issue 1775), by the rule the checkout
 * uses. A builder package keeps its parts, so the line the shopper can change is the one named. A count is only given where the
 * product page gives one (low stock); above that the exact quantity stays inside the API.
 */
export async function cartLineIssues(container: MedusaContainer, cartId: string) {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "cart",
    fields: [
      "sales_channel_id",
      "items.id",
      "items.variant_id",
      "items.product_id",
      "items.quantity",
      "items.metadata",
    ],
    filters: { id: cartId },
  });
  type Line = Required<StockLine> & {
    product_id?: string | null;
    metadata?: Record<string, unknown> | null;
  };
  const cart = data[0] as unknown as
    { sales_channel_id?: string | null; items?: (Line | null)[] | null } | undefined;
  if (!cart) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Cart not found");
  const lines = (cart.items ?? []).filter((l): l is Line => !!l);
  const inPackage = (l: Line) => !!packageOf(l);
  const shortages = await stockShortages(container, cart.sales_channel_id, lines, {
    first: inPackage,
  });
  const stock = await getStockState(container, [
    ...new Set(shortages.flatMap((s) => s.line.product_id ?? [])),
  ]);
  return shortages.map(({ line, wanted, available }): LineIssue => {
    const now = stock[line.product_id ?? ""]?.variants[line.variant_id ?? ""];
    if (now?.stock_state === "out") return { id: line.id, state: "out" };
    const left = now?.low_stock_qty;
    // With the cart to itself this line could have more: other lines take the rest.
    const shared = available < Math.min(wanted, left ?? wanted);
    return {
      id: line.id,
      state: "short",
      ...(left !== undefined && { left, max: available }),
      ...(shared && {
        shared:
          !inPackage(line) && lines.some((l) => inPackage(l) && l.variant_id === line.variant_id)
            ? "package"
            : "cart",
      }),
    };
  });
}
