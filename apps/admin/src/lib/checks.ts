/**
 * The product screen's data check banner (issue 2365): a staff-only check on a product (flagged
 * for checking, with reasons and a note) and the products that look the same (possible
 * duplicates). The API keeps both outside the product, decides the rights and records who did
 * what; this file only names the requests and the plain checks before sending.
 */
export const CHECK_REASONS = [
  "product_unclear",
  "unit_unclear",
  "no_price",
  "duplicate",
  "other",
] as const;
export type CheckReason = (typeof CHECK_REASONS)[number];
/** As the route's schema (FlagBody): the note is at most 500 characters. */
export const NOTE_MAX = 500;

export type Check = {
  product_id: string;
  reasons: string[];
  note: string | null;
  status: "open" | "checked";
  flagged_at: string | null;
  checked_at: string | null;
};
export type Twin = { id: string; title: string; handle: string };
export type CheckAnswer = { check: Check | null; twins: Twin[] };

export const checksPath = (productId: string) =>
  `/admin/product-checks?${new URLSearchParams({ product_id: productId })}` as const;
export const flagPath = (productId: string) => `/admin/products/${productId}/check` as const;
export const resolvePath = (productId: string) =>
  `/admin/products/${productId}/check/resolve` as const;

export type FlagForm = { reasons: CheckReason[]; note: string; draft: boolean };
export const NO_FLAG: FlagForm = { reasons: [], note: "", draft: false };

/** The body of the flag: reasons in their fixed order, a note only when typed. */
export function flagBody(form: FlagForm): {
  reasons: CheckReason[];
  note?: string;
  draft?: true;
} {
  const note = form.note.trim();
  return {
    reasons: CHECK_REASONS.filter((r) => form.reasons.includes(r)),
    ...(note ? { note } : {}),
    ...(form.draft ? { draft: true as const } : {}),
  };
}

/** Whether the flag may be sent: a reason picked and the note within its limit (zod counts `.length`). */
export const flagReady = (form: FlagForm): boolean =>
  form.reasons.length > 0 && form.note.trim().length <= NOTE_MAX;

/** An open check only: a checked one is history, shown in the activity log. */
export const openCheck = (answer: CheckAnswer | undefined): Check | null =>
  answer?.check?.status === "open" ? answer.check : null;

/** "Listed twice" is the suggested reason when the shop found possible duplicates. */
export const suggestedReasons = (twins: readonly Twin[]): CheckReason[] =>
  twins.length ? ["duplicate"] : [];

export const productHref = (id: string) => `/catalogue/products/${encodeURIComponent(id)}`;
