import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { publicStaffName } from "./staff-name";

/** Our own bookkeeping: the loader's noindex reasons (#65) and the state of the text (#303). */
const PRIVATE_KEYS = ["seo_noindex_auto", "content_status"];

/** `metadata` as a shopper may see it, or the same object when there is nothing to hide. */
function publicMetadata(meta: Record<string, unknown>) {
  const hide = PRIVATE_KEYS.filter((k) => k in meta);
  // An email or a user id saved as the reviewer (issue 1736).
  if ("reviewed_by" in meta && !publicStaffName(meta.reviewed_by)) hide.push("reviewed_by");
  if (!hide.length) return meta;
  return Object.fromEntries(Object.entries(meta).filter(([k]) => !hide.includes(k)));
}

/**
 * Any store answer without the product metadata that is not for shoppers: our own
 * bookkeeping (`PRIVATE_KEYS`) and a reviewer that is not a public name (issue 1736).
 * Every `metadata` at any depth, because a product can be nested in any answer (a collection, a
 * category, a cart line, an order). An object is copied only when something in it changes.
 */
export function publicProductMetadata(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const { toJSON } = value as { toJSON?: unknown };
  if (typeof toJSON === "function") {
    // Dates and Medusa's big numbers keep their own JSON form; an object that prints as a plain
    // object is looked into like any other.
    const plain: unknown = toJSON.call(value, "");
    if (!plain || typeof plain !== "object") return value;
    if (plain !== value) return publicProductMetadata(plain);
  }
  const from = value as Record<string, unknown>;
  let out = from;
  for (const k of Object.keys(from)) {
    const v = from[k];
    const kept =
      k === "metadata" && v && typeof v === "object" && !Array.isArray(v)
        ? publicMetadata(v as Record<string, unknown>)
        : publicProductMetadata(v);
    if (kept === v) continue;
    if (out === from) out = (Array.isArray(from) ? [...from] : { ...from }) as typeof out;
    out[k] = kept;
  }
  return out;
}

/** On every /store route: answers go out through publicProductMetadata. */
export function hidePrivateProductMetadata(
  _req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const json = res.json.bind(res);
  res.json = (body: unknown) => json(publicProductMetadata(body));
  next();
}
