/**
 * Discontinued product + successor redirect validation (issue 179).
 * Metadata keys on the product:
 * - `manufacturer_discontinued`: boolean
 * - `successor_id`: string | null (another published product's id)
 * - `redirect_to_successor`: boolean (only valid when discontinued && successor_id is set)
 */

import { PRODUCT_IN_STOCK_MIN } from "./stock-state";

export interface DiscontinuedInput {
  manufacturer_discontinued: boolean;
  successor_id: string | null;
  redirect_to_successor: boolean;
}

export type DiscontinuedResult =
  { ok: true; value: DiscontinuedInput } | { ok: false; error: string };

export interface SuccessorCandidate {
  id: string;
  status: string;
  metadata?: Record<string, unknown> | null;
}

/** Metadata keys that must only be written through `POST /admin/products/:id/discontinued`. */
export const SUCCESSOR_METADATA_KEYS = ["successor_id", "redirect_to_successor"] as const;

/**
 * Takes the keys that only audited routes may write out of a product write's metadata, in
 * place: the core product routes, the batch route and Medusa's CSV import (issue 1316).
 * Returns whether one of those keys was sent.
 */
export function stripSuccessorKeys(holder: { metadata?: unknown } | null | undefined): boolean {
  const meta = holder?.metadata;
  if (meta === undefined) return false;
  if (meta !== null && (typeof meta !== "object" || Array.isArray(meta))) return false;
  const rec = (meta ?? {}) as Record<string, unknown>;
  const had = Object.keys(rec).length;
  for (const key of SUCCESSOR_METADATA_KEYS) delete rec[key];
  // The product's own low-stock level is set through its audited route only (issue 817).
  delete rec[PRODUCT_IN_STOCK_MIN];
  const stripped = Object.keys(rec).length < had;
  if (rec.manufacturer_discontinued === false) {
    rec.redirect_to_successor = false;
  }
  // Medusa merges product metadata only when the update has a key: `null` or an empty object
  // replaces it and would wipe everything stored, guarded keys included (issue 1627). Nothing
  // to write means no metadata change at all; one key is still cleared by sending it as "".
  if (!Object.keys(rec).length) delete holder!.metadata;
  return stripped;
}

/** Whether a product's metadata marks it as permanently redirected to a successor (issue 179). */
export function isRedirectedToSuccessor(
  metadata: Record<string, unknown> | null | undefined,
): boolean {
  if (!metadata) return false;
  return (
    metadata.manufacturer_discontinued === true &&
    metadata.redirect_to_successor === true &&
    typeof metadata.successor_id === "string" &&
    metadata.successor_id.trim().length > 0
  );
}

/** Validate the request payload before touching the database. */
export function validateDiscontinuedPayload(raw: unknown): DiscontinuedResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }
  const b = raw as Record<string, unknown>;
  const allowed = new Set(["manufacturer_discontinued", "successor_id", "redirect_to_successor"]);
  const extra = Object.keys(b).filter((k) => !allowed.has(k));
  if (extra.length) {
    return { ok: false, error: `Unknown field(s): ${extra.join(", ")}.` };
  }
  if (typeof b.manufacturer_discontinued !== "boolean") {
    return { ok: false, error: "manufacturer_discontinued must be a boolean." };
  }
  if (
    b.successor_id !== undefined &&
    b.successor_id !== null &&
    typeof b.successor_id !== "string"
  ) {
    return { ok: false, error: "successor_id must be a product id or null." };
  }
  const successor =
    typeof b.successor_id === "string" && b.successor_id.trim() ? b.successor_id.trim() : null;
  const redirect = b.redirect_to_successor ?? false;
  if (typeof redirect !== "boolean") {
    return { ok: false, error: "redirect_to_successor must be a boolean." };
  }
  if (redirect && (!b.manufacturer_discontinued || !successor)) {
    return {
      ok: false,
      error:
        "redirect_to_successor can only be enabled when the product is marked discontinued and a successor product is chosen.",
    };
  }
  return {
    ok: true,
    value: {
      manufacturer_discontinued: b.manufacturer_discontinued,
      successor_id: successor,
      redirect_to_successor: redirect,
    },
  };
}

/**
 * Validate the chosen successor against the product itself and the successor record in Medusa.
 * Returns null when valid, or a readable error message.
 */
export function validateSuccessorTarget(
  productId: string,
  successorId: string | null,
  successor: SuccessorCandidate | null,
): string | null {
  if (!successorId) return null;
  if (successorId === productId) {
    return "A product cannot be its own successor.";
  }
  if (!successor || successor.status !== "published") {
    return "Successor product must exist and be published.";
  }
  const meta = (successor.metadata ?? {}) as Record<string, unknown>;
  if (meta.redirect_to_successor === true) {
    return "Successor product already redirects to another product; redirect chains are not allowed.";
  }
  if (typeof meta.successor_id === "string" && meta.successor_id.trim() === productId) {
    return "Successor product points back to this product; loops are not allowed.";
  }
  return null;
}

/**
 * Refuse turning redirect_to_successor ON when another product already redirects to this product
 * (reverse chain: X → P → S, issue 179 review L1).
 */
export function validateReverseChain(
  redirectOn: boolean,
  incomingRedirectIds: readonly string[],
): string | null {
  if (!redirectOn || incomingRedirectIds.length === 0) return null;
  return "Another discontinued product already redirects to this product; redirect chains are not allowed.";
}

type ProductLister = {
  listProducts(
    filters: Record<string, unknown>,
    config: Record<string, unknown>,
  ): Promise<{ id: string; metadata?: Record<string, unknown> | null }[]>;
};

/**
 * Ids of the products that already redirect to `productId` (issue 1316, L3'). Filters on
 * `metadata.successor_id` in the database, so only the few candidates are loaded, then checks
 * the redirect flags on them.
 */
export async function findIncomingRedirectIds(
  products: ProductLister,
  productId: string,
): Promise<string[]> {
  const candidates = await products.listProducts(
    { metadata: { successor_id: productId } },
    { select: ["id", "metadata"], take: null },
  );
  return candidates
    .filter((c) => c.id !== productId && isRedirectedToSuccessor(c.metadata ?? null))
    .map((c) => c.id);
}

/** Snapshot of the three discontinued metadata keys for the audit log. */
export function discontinuedSnapshot(
  metadata: Record<string, unknown> | null | undefined,
): DiscontinuedInput {
  const m = metadata ?? {};
  const raw = typeof m.successor_id === "string" ? m.successor_id.trim() : "";
  return {
    manufacturer_discontinued: m.manufacturer_discontinued === true,
    successor_id: raw || null,
    redirect_to_successor: m.redirect_to_successor === true,
  };
}
