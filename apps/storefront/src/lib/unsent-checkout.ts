import type { CheckoutDefaults } from "../components/checkout/CheckoutForm.tsx";
import type { PaymentCode } from "./checkout-data.ts";

// The details typed into the checkout, kept over a reload of that page: the one an old page makes
// by itself when it could not send the order (issue 1847), and the shopper's own (issue 2106). In
// this tab's sessionStorage for the moment of the reload only: the checkout takes them out as it
// opens, any other page of the shop drops them (sign-out and the confirmation page too), and
// after MAX_AGE_MS they are not used.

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
