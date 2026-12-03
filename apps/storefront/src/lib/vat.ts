/**
 * The VAT line under a price or total (issue 627), as a message key in `common` and its rate.
 * Null at 0 %: a shop that charges no VAT says nothing about VAT. Above 0 % the wording follows
 * the shop's setting: prices include the VAT, or it is extra.
 */
export function vatNote(
  tax: { vat_rate_pct?: number; prices_include_tax?: boolean } | null | undefined,
): { key: "vatIncluded" | "vatExcluded"; rate: string } | null {
  const rate = tax?.vat_rate_pct ?? 0;
  if (!(rate > 0)) return null;
  return {
    key: tax?.prices_include_tax === false ? "vatExcluded" : "vatIncluded",
    rate: String(rate),
  };
}
