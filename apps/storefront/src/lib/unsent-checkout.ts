import type { CheckoutDefaults } from "../components/checkout/CheckoutForm.tsx";
import type { PaymentCode } from "./checkout-data.ts";

// The details typed into the checkout, kept over a reload of that page: the one an old page makes
// by itself when it could not send the order (issue 1847), and the shopper's own (issue 2106). In
// this tab's sessionStorage for the moment of the reload only: the checkout deletes them as it
// opens and uses them only when the browser says the page was loaded again, any other page of
// the shop drops them (sign-out and the confirmation page too), and after MAX_AGE_MS they are
// not used.
//
// The browser cannot say why a page is left, so they are also written when the shopper goes to
// another website. What remains of that: they stay in this tab's storage, unused, until a page
// of the shop opens in the tab or the tab is closed; a page that is not the shop's cannot read
// them, and the checkout opened again by a link, the address bar or Back shows none of them.

const UNSENT = "tn-checkout-unsent";
const MAX_AGE_MS = 2 * 60_000;

/** What the checkout form holds now, in the shape the form takes as its defaults. */
export function formDetails(form: FormData): CheckoutDefaults {
  const text = (name: string) => String(form.get(name) ?? "");
  const address = {
    division: text("address.division"),
    district: text("address.district"),
    area: text("address.area"),
    line: text("address.line"),
  };
  return {
    name: text("name"),
    phone: text("phone"),
    email: text("email"),
    note: text("note"),
    method: text("method"),
    ...(form.has("payment") ? { payment: text("payment") as PaymentCode } : {}),
    ...(Object.values(address).every(Boolean) ? { address } : {}),
  };
}

/** True when the browser says this page was opened by loading it again. */
export function openedByReload(): boolean {
  try {
    const [opened] = performance.getEntriesByType("navigation");
    return (opened as PerformanceNavigationTiming | undefined)?.type === "reload";
  } catch {
    return false;
  }
}

/**
 * False when the browser has no storage. `signedIn`: whether somebody was signed in, when the
 * caller knows (the page's own reload happens at once and does not).
 */
export function keepUnsent(details: unknown, signedIn?: boolean): boolean {
  try {
    sessionStorage.setItem(UNSENT, JSON.stringify({ at: Date.now(), details, signedIn }));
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

/**
 * The kept details, once: deleted in every case. None when somebody signed in or out since
 * (`signedIn` is the page's answer now): one person's details are not shown to the next.
 */
export function takeUnsent<T>(signedIn?: boolean): T | null {
  try {
    const kept = JSON.parse(sessionStorage.getItem(UNSENT) ?? "null") as {
      at: number;
      details: T;
      signedIn?: boolean;
    } | null;
    dropUnsent();
    const age = kept ? Date.now() - kept.at : -1;
    if (age < 0 || age >= MAX_AGE_MS) return null;
    const same =
      kept!.signedIn === undefined || signedIn === undefined || kept!.signedIn === signedIn;
    return same ? kept!.details : null;
  } catch {
    return null;
  }
}
