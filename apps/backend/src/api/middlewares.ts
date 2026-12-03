import { defineMiddlewares } from "@medusajs/framework/http";
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";

/**
 * Store product reads may request our linked catalogue data with `fields=` (#59, #299, #301):
 * `+brand.*`, `+attribute_values.*`, `+attribute_values.attribute.*`, `+variants.price_info.*`.
 *
 * Medusa's core store product route validates `fields` against its own allow-list (and silently
 * drops anything else) before project middlewares run, so this middleware re-adds only the
 * requested fields under these link prefixes. Cost price has no link at all, so it can never be
 * selected here.
 */
export const STORE_PRODUCT_LINK_PREFIXES = ["brand.", "attribute_values.", "variants.price_info."];

const SAFE_FIELD = /^[a-z_]+(\.[a-z_]+)*(\.\*)?$/;

export function linkedStoreFields(fieldsParam: unknown): string[] {
  if (typeof fieldsParam !== "string") return [];
  return fieldsParam
    .split(",")
    .map((f) => f.trim().replace(/^[+*]/, ""))
    .filter((f) => SAFE_FIELD.test(f) && STORE_PRODUCT_LINK_PREFIXES.some((p) => f.startsWith(p)));
}

function addLinkedFields(req: MedusaRequest, _res: MedusaResponse, next: MedusaNextFunction) {
  const extra = linkedStoreFields(req.query.fields);
  if (extra.length && req.queryConfig?.fields) {
    req.queryConfig.fields = [...new Set([...req.queryConfig.fields, ...extra])];
  }
  next();
}

export default defineMiddlewares({
  routes: [
    { matcher: "/store/products", methods: ["GET"], middlewares: [addLinkedFields] },
    { matcher: "/store/products/:id", methods: ["GET"], middlewares: [addLinkedFields] },
  ],
});
