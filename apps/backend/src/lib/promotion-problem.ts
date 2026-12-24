/** Settings of a promotion that Medusa saves but that never work in the shop (issue 2051). */
export type PromotionSettings = {
  is_automatic?: boolean | null;
  application_method?: { target_type?: string | null; currency_code?: string | null } | null;
};
type Text = { en: string; bn: string };

const DELIVERY_CODE: Text = {
  en: "A free delivery promotion with a code does not work in the shop. Set Method to Automatic. Every customer then gets it without a code.",
  bn: "কোডসহ ফ্রি ডেলিভারির প্রমোশন শপে কাজ করে না। Method ঘরে Automatic বেছে নিন। তখন কোড ছাড়াই সব গ্রাহক এটি পাবেন।",
};

/** The currency as Medusa's form names it, e.g. "Bangladeshi Taka". */
const currencyName = (code: string) =>
  new Intl.DisplayNames(["en"], { type: "currency" }).of(code.toUpperCase());

const wrongCurrency = (shop: string): Text => ({
  en: `This amount is not in your shop's currency. Choose ${currencyName(shop)} next to Currency Code. Otherwise the promotion does not work in the shop.`,
  bn: `টাকার অঙ্কটি আপনার শপের মুদ্রায় নয়। Currency Code-এর পাশে ${currencyName(shop)} বেছে নিন। নইলে প্রমোশনটি শপে কাজ করবে না।`,
});

/** Medusa's edit form has no currency. Nothing is lost: no order can have used the promotion. */
const wrongCurrencySaved = (shop: string): Text => ({
  en: `The amount is not in your shop's currency, and the currency of a saved promotion can't be changed. Delete this promotion and create it again with ${currencyName(shop)}.`,
  bn: `টাকার অঙ্কটি আপনার শপের মুদ্রায় নয়, আর সেভ করা প্রমোশনের মুদ্রা বদলানো যায় না। এই প্রমোশনটি মুছে ফেলুন এবং ${currencyName(shop)} দিয়ে আবার তৈরি করুন।`,
});

/**
 * Why a promotion never works in the shop, in words for staff, or null. Read by the refusal on
 * save (promotion-settings.ts) and by the notice on the promotion's page. `currencies`: those of
 * the shop's regions; a cart has its region's.
 */
export function promotionProblem(
  { is_automatic, application_method: method }: PromotionSettings,
  currencies: string[],
  saved: boolean,
): Text | null {
  // `couponBlock` (coupon.ts) refuses a delivery discount with a code; an automatic one works.
  if (method?.target_type === "shipping_methods" && !is_automatic) return DELIVERY_CODE;
  // In the letters as saved: Medusa compares them exactly, so "BDT" never matches a "bdt" cart.
  const currency = method?.currency_code;
  const shop = currencies[0];
  if (!shop || !currency || currencies.includes(currency)) return null;
  return saved ? wrongCurrencySaved(shop) : wrongCurrency(shop);
}
