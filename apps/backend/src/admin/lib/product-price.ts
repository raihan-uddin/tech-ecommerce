// Display helpers of the product page's Price box (issue 2303). Which price is the shop's, and
// how a save keeps the other prices, is the server's rule (lib/shop-price.ts, issue 2311): the box
// reads GET /admin/variants/:id/pricing and saves with POST /admin/variants/:id/shop-price.

/** A region price that is set and differs from `amount`: customers would not pay `amount`. */
export const regionConflict = (region: number | null, amount: number | null) =>
  region !== null && region !== amount;

/** A card price outside cash … 1.5 × cash after the change (the rule of `assertSaneCardAmount`). */
export const cardOutOfRange = (card: number | null, cash: number) =>
  card !== null && (card < cash || card > cash * 1.5);
