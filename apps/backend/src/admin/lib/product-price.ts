// Display helpers of the product page's Price box (issue 2303). Which price is the shop's, and
// how a save keeps the other prices, is the server's rule (lib/shop-price.ts, issue 2311): the box
// reads GET /admin/variants/:id/pricing and saves with POST /admin/variants/:id/shop-price.

/** A region price that is set and differs from `amount`: customers would not pay `amount`. */
export const regionConflict = (region: number | null, amount: number | null) =>
  region !== null && region !== amount;

/** A card price outside cash … 1.5 × cash after the change (the rule of `assertSaneCardAmount`). */
export const cardOutOfRange = (card: number | null, cash: number) =>
  card !== null && (card < cash || card > cash * 1.5);

/**
 * What customers will pay after a save in the box: the region price stays unless the save removes
 * it (`removeRegion`, sent only when there is one), as the server reads it (lib/shop-price.ts).
 */
export const paidAfterSave = (region: number | null, removeRegion: boolean, amount: number) =>
  (removeRegion ? null : region) ?? amount;

/**
 * The server refuses a save that changes what customers pay and leaves the card price outside
 * 1–1.5 × it (issue 2350, `assertCardFitsNewPrice`): the same check, so Save is off beforehand.
 */
export const cardBlocksSave = (card: number | null, paidNow: number | null, paidAfter: number) =>
  paidAfter !== paidNow && cardOutOfRange(card, paidAfter);

/** The card prices that fit a cash price: from it to 1.5 × it, in whole taka. */
export const cardRange = (cash: number) => ({ min: cash, max: Math.floor(cash * 1.5) });

/**
 * A card price to go with a new price customers pay (owner, 1 Jan 2027): the same markup over
 * the price customers pay now, within the range, in whole taka. Without a price now: the card
 * price itself, within the range.
 */
export function suggestCard(card: number, paidNow: number | null, willPay: number): number {
  const { min, max } = cardRange(willPay);
  const kept = paidNow ? Math.round((card / paidNow) * willPay) : card;
  return Math.min(max, Math.max(min, kept));
}
