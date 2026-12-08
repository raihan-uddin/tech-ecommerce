import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";

/**
 * Order metadata keys a customer may see in Store API responses. Staff notes (`cod_call`) and
 * anything added later stay private by default: every other `metadata` key is removed.
 * `courier` is the courier name on a fulfilment (tracking); `pickup_ready` keeps only `at`, so no
 * staff id or email leaves the API; `sale_unit` is how an order line was sold (metre or piece).
 */
const PUBLIC_METADATA: Record<string, (v: unknown) => unknown> = {
  courier: (v) => v,
  // On an order line (issue 840): the unit it was sold in. The same facts the shop shows.
  sale_unit: (v) => v,
  // On the online-payment fee line (issue 494): which method and percent, shown as "Payment fee".
  payment_fee: (v) =>
    v && typeof v === "object"
      ? {
          code: String((v as { code?: unknown }).code ?? ""),
          percent: Number((v as { percent?: unknown }).percent ?? 0),
        }
      : null,
  pickup_ready: (v) =>
    v && typeof v === "object" && "at" in v ? { at: (v as { at: unknown }).at } : null,
};

/** Every `metadata` object, at any depth, reduced to the public keys. */
export function publicOrderMetadata(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(publicOrderMetadata);
  if (!value || typeof value !== "object" || value instanceof Date) return value;
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => {
      if (k !== "metadata" || !v || typeof v !== "object" || Array.isArray(v)) {
        return [k, publicOrderMetadata(v)];
      }
      const kept = Object.entries(v)
        .filter(([mk]) => Object.hasOwn(PUBLIC_METADATA, mk)) // not `in`: no prototype keys
        .map(([mk, mv]) => [mk, PUBLIC_METADATA[mk]!(mv)]);
      return [k, Object.fromEntries(kept)];
    }),
  );
}

/** Store middleware on order routes: filters the JSON response through publicOrderMetadata. */
export function stripPrivateOrderMetadata(
  _req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const json = res.json.bind(res);
  res.json = (body: unknown) => json(publicOrderMetadata(body));
  next();
}
