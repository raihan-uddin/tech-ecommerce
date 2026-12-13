// The signed-in customer's wishlist (issue 196), as the backend serves it (apps/backend
// src/api/store/customers/me/wishlist): 401 without a session; GET lists the caller's items,
// newest first, with `added_amount` (the price when saved); POST {variant_ids} saves the
// published ones not saved yet (404 when none is a product) and DELETE /:variant_id removes one
// (not saved is not an error); both answer with the whole list. Each item has `price_alert`:
// POST/DELETE /:variant_id/price-alert turn its price-drop switch on (target: price − 1) and off.
import type { IncomingMessage, ServerResponse } from "node:http";
import { customerFor } from "./auth.ts";
import { products } from "./fixtures.ts";

type Item = {
  id: string;
  customer: string;
  variant_id: string;
  product_id: string;
  added_amount: number | null;
  created_at: string;
  /** The price-drop switch: the waiting alert's target, or null. */
  watch: number | null;
};

const items: Item[] = [];
let seq = 0;

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

/** Test hook: the price a saved item had when it was saved (to show "Price ↓ N%"). */
export function setAddedAmount(variantId: string, amount: number) {
  for (const i of items) if (i.variant_id === variantId) i.added_amount = amount;
}

const view = (customer: string) =>
  items
    .filter((i) => i.customer === customer)
    .map((item) => {
      const { id, variant_id, product_id, added_amount, created_at, watch } = item;
      const p = products.find((x) => x.id === product_id)!;
      return {
        ...{ id, variant_id, product_id, added_amount, created_at },
        product: { title: p.title, handle: p.handle, thumbnail: p.thumbnail ?? null },
        price_alert: watch === null ? null : { target_amount: watch },
      };
    });

export function handleWishlist(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  body: () => Promise<Record<string, unknown>>,
): boolean {
  const path = url.pathname;
  const hook = /^\/__mock\/wishlist\/([^/]+)$/.exec(path);
  if (hook && req.method === "POST") {
    setAddedAmount(hook[1]!, Number(url.searchParams.get("added_amount")));
    return (json(res, 200, { ok: true }), true);
  }
  const alert = /^\/store\/customers\/me\/wishlist\/([^/]+)\/price-alert$/.exec(path);
  if (alert && (req.method === "POST" || req.method === "DELETE")) {
    const customer = customerFor(req)?.id;
    if (!customer) return (json(res, 401, { type: "unauthorized", message: "Unauthorized" }), true);
    const item = items.find((i) => i.customer === customer && i.variant_id === alert[1]);
    if (!item)
      return (json(res, 404, { type: "not_found", message: "Not on your wishlist" }), true);
    item.watch = req.method === "POST" && item.added_amount ? item.added_amount - 1 : null;
    return (json(res, 200, { items: view(customer) }), true);
  }
  const one = /^\/store\/customers\/me\/wishlist\/([^/]+)$/.exec(path);
  const list = path === "/store/customers/me/wishlist";
  if (
    !(list && (req.method === "GET" || req.method === "POST")) &&
    !(one && req.method === "DELETE")
  )
    return false;
  const customer = customerFor(req)?.id;
  if (!customer) return (json(res, 401, { type: "unauthorized", message: "Unauthorized" }), true);

  if (one) {
    const at = items.findIndex((i) => i.customer === customer && i.variant_id === one[1]);
    if (at >= 0) items.splice(at, 1);
    return (json(res, 200, { items: view(customer) }), true);
  }
  if (req.method === "GET") return (json(res, 200, { items: view(customer) }), true);

  void body().then((b) => {
    const ids = Array.isArray(b.variant_ids) ? b.variant_ids.map(String) : [];
    let found = 0;
    for (const id of ids) {
      const p = products.find((x) => x.variants.some((v) => v.id === id));
      if (!p) continue;
      found++;
      if (items.some((i) => i.customer === customer && i.variant_id === id)) continue;
      const v = p.variants.find((x) => x.id === id) as
        { calculated_price?: { calculated_amount?: number } } | undefined;
      items.unshift({
        id: `wish_${++seq}`,
        customer,
        variant_id: id,
        product_id: p.id,
        added_amount: v?.calculated_price?.calculated_amount ?? null,
        created_at: new Date().toISOString(),
        watch: null,
      });
    }
    if (!found) json(res, 404, { type: "not_found", message: "Product not found" });
    else json(res, 200, { items: view(customer) });
  });
  return true;
}
