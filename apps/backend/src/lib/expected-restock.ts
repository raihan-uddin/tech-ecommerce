import type { MedusaContainer } from "@medusajs/framework/types";
import { EXPECTED_RESTOCK_MODULE } from "../modules/expected-restock";
import type ExpectedRestockModuleService from "../modules/expected-restock/service";
import type { ProductStock } from "./stock-state";

/**
 * The "Expected" stock state (issue 319, package-builder-spec §3): a sold-out product is expected
 * only while a purchase really exists, that is an open expected restock record whose date has not
 * passed. The Store API and the search index then carry `expected_date` (`YYYY-MM-DD`) next to
 * `stock_state: "out"`; without such a record the field is absent. The state stays `out` so every
 * rule about sold-out products (not buyable, listed last, Notify me) keeps applying. The
 * supplier, reference and quantity are staff data and are never added.
 */

/** Today as the shop's calendar day (`YYYY-MM-DD`). */
export const shopToday = (now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(now);

/** A real calendar day written `YYYY-MM-DD`. */
export function isCalendarDay(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** The earliest date still to come of each variant's open records, by variant id. */
export async function expectedDates(
  container: MedusaContainer,
  variantIds: string[],
  today = shopToday(),
): Promise<Record<string, string>> {
  if (!variantIds.length) return {};
  const rows = await container
    .resolve<ExpectedRestockModuleService>(EXPECTED_RESTOCK_MODULE)
    .listExpectedRestocks(
      { variant_id: variantIds, status: "open", expected_date: { $gte: today } },
      { select: ["variant_id", "expected_date"] },
    );
  const out: Record<string, string> = {};
  for (const r of rows) {
    const prev = out[r.variant_id];
    if (!prev || r.expected_date < prev) out[r.variant_id] = r.expected_date;
  }
  return out;
}

/**
 * Adds `expected_date` to every sold-out variant that has one and to its product when the product
 * itself is sold out (the earliest of its variants' dates). Nothing is read when nothing is out.
 */
export async function withExpectedDates(
  container: MedusaContainer,
  states: Record<string, ProductStock>,
): Promise<Record<string, ProductStock>> {
  const out = Object.values(states).flatMap((p) =>
    Object.entries(p.variants).flatMap(([id, v]) => (v.stock_state === "out" ? [id] : [])),
  );
  const dates = await expectedDates(container, out);
  if (!Object.keys(dates).length) return states;
  return Object.fromEntries(
    Object.entries(states).map(([id, p]) => {
      const variants = Object.fromEntries(
        Object.entries(p.variants).map(([vid, v]) => [
          vid,
          v.stock_state === "out" && dates[vid] ? { ...v, expected_date: dates[vid] } : v,
        ]),
      );
      const first = Object.values(variants)
        .flatMap((v) => (v.expected_date ? [v.expected_date] : []))
        .sort()[0];
      return [
        id,
        { ...p, ...(p.stock_state === "out" && first ? { expected_date: first } : {}), variants },
      ];
    }),
  );
}
