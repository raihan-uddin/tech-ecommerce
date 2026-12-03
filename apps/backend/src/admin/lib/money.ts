/**
 * Whole taka with Bangladeshi digit grouping (lakh/crore): 118500 → "৳1,18,500" (#278).
 * Latin digits everywhere, as on the storefront (HANDOFF §2).
 */
export function formatTaka(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return "—";
  const sign = amount < 0 ? "-" : "";
  const digits = String(Math.round(Math.abs(amount)));
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${sign}৳${rest ? `${rest},${last3}` : last3}`;
}
