import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { normalizeBdMobile } from "./bd-mobile";

/**
 * Customer phone numbers in the admin (#333). Numbers are stored as "01XXXXXXXXX" (the store's
 * own sign-up and checkout do this); Medusa's search `q` is a plain substring match, so a search for
 * "+8801712345678" or "01712-345678" found nothing. These two middlewares close that gap:
 *
 * - `normalisePhoneSearch` (the lists of customers, orders and drafts, and the exports of the first
 *   two, #2058): a phone-like `q` is turned into the stored form, so local, 880 and +880 forms, with
 *   spaces or dashes, all find the row. Anything else (names, emails, order numbers, partial local
 *   numbers) is left to Medusa.
 * - `normaliseCustomerPhoneBody` (POST /admin/customers and /:id): a Bangladesh mobile number
 *   typed by staff is saved in the stored form. Other numbers are kept as typed; an empty or
 *   whitespace-only one is saved as no phone (null).
 */

/** The search text as stored, or the text unchanged when it is not a phone number. */
export function phoneSearchTerm(q: string): string {
  const full = normalizeBdMobile(q);
  if (full) return full;
  // A partial number in international form: "+88017123" finds numbers starting "017123". Without
  // the + it must go on like a mobile number, since "8805" can be an order number.
  const s = q.replace(/[\s\-().]/g, "");
  const intl = /^(?:(?:\+|00)880(\d{1,9})|880(1[3-9]\d{0,7}))$/.exec(s);
  return intl ? `0${intl[1] ?? intl[2]}` : q;
}

export function normalisePhoneSearch(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const q = req.query?.q;
  if (typeof q === "string" && q.trim()) {
    const term = phoneSearchTerm(q.trim());
    req.query.q = term;
    // Core's list validation may already have copied `q` into the filters.
    const filters = req.filterableFields as Record<string, unknown> | undefined;
    if (filters && typeof filters.q === "string") filters.q = term;
  }
  next();
}

export function normaliseCustomerPhoneBody(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  // Core may already have validated the body; its handler reads `validatedBody`.
  for (const body of [req.body, req.validatedBody] as ({ phone?: unknown } | undefined)[]) {
    if (body && typeof body.phone === "string") {
      // Empty or only spaces is no phone: "" would match erased rows (issue 1614).
      body.phone = (normalizeBdMobile(body.phone) ?? body.phone.trim()) || null;
    }
  }
  next();
}
