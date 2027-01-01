import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { isDeepStrictEqual } from "node:util";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { deny, staffAccess } from "./rbac/guard";
import { OWNER_ROLE } from "./rbac/matrix";
import { withLocks } from "./stock-lock";
import { untilAnswered } from "./stock-lock-middleware";
import { CURRENCY_LIST_REFUSED, TAX_BUSY, TAX_OWNER_ONLY } from "./tax-setting-text";

// VAT has one way in, Settings → Tax, and only the Owner uses it. Medusa keeps the same values in
// its regions (`automatic_taxes`) and price preferences (`is_tax_inclusive`, per region or
// currency). Price preferences, new regions and deleting a region are the Owner's (route-table.ts).
// Medusa's region and store forms send the values with every save, so there a save that leaves
// them as they are goes on, and one that changes them is the Owner's. So are a region's countries
// and currency, and the shop's currencies: they decide which of the values count.

/** The lock every save of these values holds, Settings → Tax included. */
export const TAX_LOCK = "tax-settings";

class TaxBusyError extends Error {
  readonly status = 409;
  readonly statusCode = 409;
  readonly expose = true;
}

type Body = Record<string, unknown>;
/** Whether the save changes a value. Runs under the lock. */
type Changes = (container: MedusaContainer, body: Body, id: string) => Promise<boolean>;

/** The stored preference, or undefined. */
async function preference(container: MedusaContainer, attribute: string, value: string) {
  const [row] = await container
    .resolve(Modules.PRICING)
    .listPricePreferences({ attribute: [attribute], value: [value] }, { take: 1 });
  return row && Boolean(row.is_tax_inclusive);
}

const codes = (list: unknown[]) => [...new Set(list.map((c) => String(c).toLowerCase()))].sort();

const REGION_FIELDS = ["automatic_taxes", "is_tax_inclusive", "countries", "currency_code"];

/** POST /admin/regions/:id */
const regionChanges: Changes = async (container, body, id) => {
  const [stored] = await container
    .resolve(Modules.REGION)
    .listRegions({ id: [id] }, { relations: ["countries"], take: 1 });
  if (!stored) return false; // Medusa answers 404.
  const { automatic_taxes, is_tax_inclusive, countries, currency_code } = body;
  return (
    (automatic_taxes !== undefined && automatic_taxes !== stored.automatic_taxes) ||
    // Without a preference Medusa's form shows, and sends, false.
    (is_tax_inclusive !== undefined &&
      is_tax_inclusive !== ((await preference(container, "region_id", id)) ?? false)) ||
    (countries !== undefined &&
      !(
        Array.isArray(countries) &&
        isDeepStrictEqual(codes(countries), codes(stored.countries.map((c) => c.iso_2)))
      )) ||
    (currency_code !== undefined && String(currency_code).toLowerCase() !== stored.currency_code)
  );
};

const codeOf = (c: Body | null) => String(c?.currency_code).toLowerCase();

/** POST /admin/stores/:id. A VAT value left out stays as it is. */
const storeChanges: Changes = async (container, body, id) => {
  const [stored] = await container
    .resolve(Modules.STORE)
    .listStores({ id: [id] }, { relations: ["supported_currencies"], take: 1 });
  if (!stored) return false; // Medusa answers 404.
  const sent = body.supported_currencies as (Body | null)[];
  const has = stored.supported_currencies ?? [];
  const defaults = (list: (Body | null)[]) => list.filter((c) => c?.is_default).map(codeOf);
  if (
    !isDeepStrictEqual(codes(sent.map(codeOf)), codes(has.map((c) => c.currency_code))) ||
    !isDeepStrictEqual(defaults(sent), defaults(has as unknown as Body[]))
  ) {
    return true;
  }
  const rows = await container
    .resolve(Modules.PRICING)
    .listPricePreferences(
      { attribute: ["currency_code"], value: sent.map(codeOf) },
      { take: sent.length },
    );
  const withVat = new Map(rows.map((r) => [r.value, Boolean(r.is_tax_inclusive)]));
  // Without a preference Medusa takes prices as without VAT.
  return sent.some(
    (c) =>
      c?.is_tax_inclusive !== undefined && c.is_tax_inclusive !== (withVat.get(codeOf(c)) ?? false),
  );
};

/** Medusa would store a code with the space, as another currency. */
const badList = (list: (Body | null)[]) => {
  const sent = list.map(codeOf);
  return new Set(sent).size < sent.length || sent.some((c) => /\s/.test(c));
};

/**
 * Holds the lock until the handler has answered, and refuses a change by anyone but the Owner.
 * Without `changes` it only holds the lock (the route itself is the Owner's). 409 when the lock
 * stays taken. It is Medusa's locking module, so it keeps no database connection meanwhile.
 */
const guard =
  (changes?: Changes, applies: (body: Body) => boolean = () => true) =>
  async (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Body;
    if (!applies(body)) return next();
    let entered = false;
    try {
      await withLocks(
        req.scope,
        [TAX_LOCK],
        async () => {
          if (
            changes &&
            staffAccess(req).role !== OWNER_ROLE &&
            (await changes(req.scope, body, req.params.id ?? ""))
          ) {
            deny(req, res, TAX_OWNER_ONLY);
            return;
          }
          entered = true;
          await untilAnswered(res, next);
        },
        () => new TaxBusyError(TAX_BUSY),
      );
    } catch (err) {
      if (!entered) next(err);
    }
  };

/** For the other fields nothing is asked, and no lock is taken. */
export const regionTaxGuard = guard(regionChanges, (body) => REGION_FIELDS.some((f) => f in body));
const storeGuard = guard(storeChanges, (body) => Array.isArray(body.supported_currencies));
/** A list nobody means to send is refused first, without the lock. */
export const storeTaxGuard = (
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) => {
  const list = (req.body as Body | null)?.supported_currencies;
  if (Array.isArray(list) && badList(list)) {
    return next(new MedusaError(MedusaError.Types.INVALID_DATA, CURRENCY_LIST_REFUSED));
  }
  // Medusa keeps the code of a VAT value as it is sent, and reads it in small letters. Core has
  // checked and copied the body by now: the copy is what its route saves.
  const copy = (req.validatedBody as Body | undefined)?.supported_currencies;
  if (Array.isArray(copy)) for (const c of copy) c.currency_code = codeOf(c);
  return storeGuard(req, res, next);
};
/** On the Owner's own routes: only the lock. */
export const holdTaxLock = guard();
