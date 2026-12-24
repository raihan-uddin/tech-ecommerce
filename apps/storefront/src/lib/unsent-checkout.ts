// The details of an order that an old page could not send (issue 1847), in this tab's
// sessionStorage for the moment of a reload only: the checkout takes them out as it opens, any
// other page of the shop drops them (sign-out and the confirmation page too), and after MAX_AGE_MS
// they are not used.

const UNSENT = "tn-checkout-unsent";
const MAX_AGE_MS = 2 * 60_000;

/** False when the browser has no storage. */
export function keepUnsent(details: unknown): boolean {
  try {
    sessionStorage.setItem(UNSENT, JSON.stringify({ at: Date.now(), details }));
    return true;
  } catch {
    return false;
  }
}

export function dropUnsent(): void {
  try {
    sessionStorage.removeItem(UNSENT);
  } catch {
    // Nothing was kept.
  }
}

/** The kept details, once. */
export function takeUnsent<T>(): T | null {
  try {
    const kept = JSON.parse(sessionStorage.getItem(UNSENT) ?? "null") as {
      at: number;
      details: T;
    } | null;
    dropUnsent();
    const age = kept ? Date.now() - kept.at : -1;
    return age >= 0 && age < MAX_AGE_MS ? kept!.details : null;
  } catch {
    return null;
  }
}
