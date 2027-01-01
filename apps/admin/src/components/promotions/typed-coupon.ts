import type { CouponDraft } from "../../lib/promotions.ts";

/** The form as typed, for the new coupon's own page after a failed later step (this tab only). */
const TYPED_PREFIX = "technova.coupon-typed.";
export const typedKey = (id: string) => `${TYPED_PREFIX}${id}`;
export function keepTyped(id: string, draft: CouponDraft) {
  try {
    sessionStorage.setItem(typedKey(id), JSON.stringify(draft));
  } catch {
    // Storage full or off: the page shows the saved values.
  }
}
/** Read in the state's first value (React may call it twice); dropped once shown (an effect). */
export function takeTyped(id: string): CouponDraft | null {
  try {
    const raw = sessionStorage.getItem(typedKey(id));
    return raw ? (JSON.parse(raw) as CouponDraft) : null;
  } catch {
    return null;
  }
}

/** Dropped once the page has shown it. */
export function dropTyped(id: string) {
  try {
    sessionStorage.removeItem(typedKey(id));
  } catch {
    // Nothing kept.
  }
}

/** At sign-out: no typed coupon stays for the next person on this computer. */
export function clearTypedCoupons() {
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(TYPED_PREFIX)) sessionStorage.removeItem(key);
    }
  } catch {
    // Storage off: nothing kept.
  }
}
