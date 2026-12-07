import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { quantityRule, saleUnit, type SaleUnit } from "./sale-unit";

/** How a variant is sold, as the Store API sends it (issue 840). A piece is min 1, step 1. */
export type StoreSaleUnit = { sold_by: "metre" | "piece"; min: number; step: number };

export const storeSaleUnit = (unit: SaleUnit): StoreSaleUnit => ({
  sold_by: unit.soldBy,
  ...quantityRule(unit),
});

type Variant = { id?: string };
type Line = { variant_id?: string | null };
type Product = { variants?: Variant[] | null };
type Basket = { items?: Line[] | null };
type Body = {
  product?: Product;
  products?: Product[];
  cart?: Basket;
  order?: Basket;
  orders?: Basket[];
};

const withUnit = <T extends object>(row: T, unit: StoreSaleUnit | undefined): T =>
  unit ? { ...row, sale_unit: unit } : row;

/** Adds `sale_unit` to every product variant and every cart or order line of `body`. */
export function withSaleUnits<B extends Body>(body: B, units: Map<string, StoreSaleUnit>): B {
  const product = (p: Product): Product =>
    Array.isArray(p.variants)
      ? { ...p, variants: p.variants.map((v) => withUnit(v, units.get(v.id ?? ""))) }
      : p;
  const basket = (b: Basket): Basket =>
    Array.isArray(b.items)
      ? { ...b, items: b.items.map((i) => withUnit(i, units.get(i.variant_id ?? ""))) }
      : b;
  return {
    ...body,
    ...(body.product ? { product: product(body.product) } : {}),
    ...(body.products ? { products: body.products.map(product) } : {}),
    ...(body.cart ? { cart: basket(body.cart) } : {}),
    ...(body.order ? { order: basket(body.order) } : {}),
    ...(body.orders ? { orders: body.orders.map(basket) } : {}),
  };
}

/** The variant ids `withSaleUnits` would label. */
export function saleUnitVariantIds(body: Body): string[] {
  const products = [...(body.products ?? []), ...(body.product ? [body.product] : [])];
  const baskets = [
    ...(body.orders ?? []),
    ...(body.order ? [body.order] : []),
    ...(body.cart ? [body.cart] : []),
  ];
  const ids = [
    ...products.flatMap((p) => (Array.isArray(p.variants) ? p.variants.map((v) => v.id) : [])),
    ...baskets.flatMap((b) => (Array.isArray(b.items) ? b.items.map((i) => i.variant_id) : [])),
  ];
  return [...new Set(ids.filter((id): id is string => typeof id === "string" && !!id))];
}

type Metadata = Record<string, unknown> | null | undefined;

async function saleUnitsOf(container: MedusaContainer, ids: string[]) {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_variant",
    fields: ["id", "metadata", "product.metadata"],
    filters: { id: ids },
  });
  return new Map(
    (data as { id: string; metadata?: Metadata; product?: { metadata?: Metadata } | null }[]).map(
      (v) => [v.id, storeSaleUnit(saleUnit(v.metadata, v.product?.metadata))],
    ),
  );
}

/**
 * Store product, cart and order reads: every variant and every line gets `sale_unit`
 * (`sold_by`, `min`, `step`), worked out here from the variant's setting or its product's
 * imported one, so the storefront shows the rule the cart hooks enforce. Variant metadata itself
 * is not sent. If the lookup fails the response is 503, never a metre product shown as a piece.
 */
export function addStoreSaleUnits(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const json = res.json.bind(res);
  res.json = ((raw: unknown) => {
    const body = (raw ?? {}) as Body;
    const ids = raw && typeof raw === "object" ? saleUnitVariantIds(body) : [];
    if (!ids.length) return json(raw);
    saleUnitsOf(req.scope, ids).then(
      (units) => json(withSaleUnits(body, units)),
      (err: Error) => {
        req.scope
          .resolve(ContainerRegistrationKeys.LOGGER)
          .error(`[sale-unit] lookup failed: ${err.message}`);
        res.status(503);
        json({ type: "unavailable", message: "Product information is temporarily unavailable." });
      },
    );
    return res;
  }) as typeof res.json;
  next();
}
