import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { withExpectedDates } from "./expected-restock";
import { getStockState, type ProductStock } from "./stock-state";

/** Removes the exact stock count (`inventory_quantity`) at any depth (#182: state only). */
export function stripQuantity(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripQuantity);
  if (!value || typeof value !== "object" || value instanceof Date) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([k]) => k !== "inventory_quantity")
      .map(([k, v]) => [k, stripQuantity(v)]),
  );
}

type Product = { id?: string; variants?: { id?: string }[] | null };

/** Adds `stock_state` (+ `low_stock_qty` when low) to each product and its variants. */
export function withStock(products: Product[], states: Record<string, ProductStock>) {
  return products.map((p) => {
    const s = p.id ? states[p.id] : undefined;
    if (!s) return p;
    const { variants, ...product } = s;
    return {
      ...p,
      ...product,
      ...(Array.isArray(p.variants)
        ? {
            variants: p.variants.map((v) =>
              v.id && variants[v.id] ? { ...v, ...variants[v.id] } : v,
            ),
          }
        : {}),
    };
  });
}

/**
 * Store product reads (`/store/products`, `/store/products/:id`): every product and variant gets
 * its `stock_state` (`in` | `low` | `out`) and, only when low,
 * `low_stock_qty`, and only when out with a restock expected, `expected_date` (issue 319). The
 * exact `inventory_quantity` is never returned, even when requested. If the stock lookup fails
 * the response is 503, never a list without states.
 */
export function addStoreStock(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  const json = res.json.bind(res);
  res.json = ((raw: unknown) => {
    const body = stripQuantity(raw) as { product?: Product; products?: Product[] };
    const list = body?.products ?? (body?.product ? [body.product] : []);
    const ids = list.flatMap((p) => (p.id ? [p.id] : []));
    if (!ids.length) return json(body);
    getStockState(req.scope, ids)
      .then((states) => withExpectedDates(req.scope, states))
      .then(
        (states) => {
          const products = withStock(list, states);
          json(body.products ? { ...body, products } : { ...body, product: products[0] });
        },
        (err: Error) => {
          // Never a product list without stock states: the storefront would cache it as
          // "everything out of stock". 503 makes it show its unavailable state and retry.
          req.scope
            .resolve(ContainerRegistrationKeys.LOGGER)
            .error(`[stock] state lookup failed: ${err.message}`);
          res.status(503);
          json({ type: "unavailable", message: "Stock information is temporarily unavailable." });
        },
      );
    return res;
  }) as typeof res.json;
  next();
}
