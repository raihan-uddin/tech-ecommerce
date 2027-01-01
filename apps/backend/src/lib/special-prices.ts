// A variant's own special prices: for a customer group, from an order total, from a quantity.
// Medusa's price table has one cell per currency and one per region, so its save leaves them out,
// and Medusa deletes what a save leaves out (issue 2444). The admin imports this file to say the
// text in both languages (admin/lib/sdk.ts), so no server code here.

export const SPECIAL_PRICE_STAYS =
  'Not saved. This product has a special price, for example for a customer group or from a certain quantity, and this save would remove it. Change the normal price in the box "Price" on the product\'s page: the special price stays. Do you want to remove the special price? Open the variant, switch on "Call for price" in its card "Price info" and save: that removes all prices of the variant. Then switch it off, save, and type the normal price again in the box "Price".';

/** As in price-margin-guard.ts, which the admin cannot import. */
type Price = {
  currency_code: string;
  min_quantity?: number | null;
  max_quantity?: number | null;
  rules?: Record<string, unknown>;
};

/** The rules as text, each with its operator, whatever their order. */
const rulesOf = (p: Price) =>
  Object.entries(p.rules ?? {})
    .filter(([, v]) => v !== null && v !== undefined)
    .flatMap(([attribute, v]) =>
      (Array.isArray(v) ? v : [{ operator: "eq", value: v }]).map(
        (r: { operator: string; value: unknown }) => `${attribute} ${r.operator} ${r.value}`,
      ),
    )
    .sort();

/** Not the normal price, nor a region's: those have a cell of their own. */
function isSpecial(p: Price) {
  const rules = rulesOf(p);
  return (
    p.min_quantity != null ||
    p.max_quantity != null ||
    rules.length > 1 ||
    (rules.length === 1 && !rules[0]!.startsWith("region_id eq "))
  );
}

/** Whom the price is for, without its amount: that may change. */
const placeOf = (p: Price) =>
  JSON.stringify([
    p.currency_code.toLowerCase(),
    p.min_quantity ?? null,
    p.max_quantity ?? null,
    rulesOf(p),
  ]);

/** Whether a save takes a stored special price away, or makes it a price for others. */
export const losesSpecialPrice = (changes: { before: Price[]; after: Price[] }[]) =>
  changes.some(({ before, after }) => {
    const kept = new Set(after.map(placeOf));
    return before.some((p) => isSpecial(p) && !kept.has(placeOf(p)));
  });
