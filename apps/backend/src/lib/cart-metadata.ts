import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";

/**
 * Cart metadata a shopper may set (#720). Completing a cart copies its metadata to the order,
 * where staff data lives (`cod_call`, `pickup_ready`, `courier`), so a store request keeps only
 * these keys and drops everything else: a shopper can never make an order look phone-confirmed.
 */
export const NOTE_MAX = 500;

// "" is always kept: Medusa deletes a metadata key set to "" (clearing a note or locale).
// Invalid values are dropped, never a 400, so a checkout is not blocked by its metadata.
const ALLOWED: Record<string, (v: unknown) => boolean> = {
  locale: (v) => v === "en" || v === "bn" || v === "",
  note: (v) => typeof v === "string" && v.length <= NOTE_MAX,
};

/** `metadata` reduced to the allowed keys with valid values; null/undefined kept as is. */
export function allowedCartMetadata(metadata: unknown): unknown {
  if (metadata === null || metadata === undefined) return metadata;
  if (typeof metadata !== "object" || Array.isArray(metadata)) return {};
  return Object.fromEntries(
    Object.entries(metadata).filter(([k, v]) => Object.hasOwn(ALLOWED, k) && ALLOWED[k]!(v)),
  );
}

/** Store middleware on POST /store/carts and /store/carts/:id. */
export function cartMetadataAllowlist(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  // Before or after Medusa's own body validation: clean whichever body the handler reads.
  for (const body of [req.body, (req as { validatedBody?: unknown }).validatedBody]) {
    if (body && typeof body === "object" && "metadata" in body) {
      const b = body as { metadata?: unknown };
      b.metadata = allowedCartMetadata(b.metadata);
    }
  }
  next();
}
