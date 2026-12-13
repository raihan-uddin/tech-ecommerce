import { model } from "@medusajs/framework/utils";

// The 404 log (issue 517): one row per missing path and day, with how often it was asked for.
// Path only, never a query string; the referrer is the host only. No IP, no cookie, no person.
export const NotFoundHit = model
  .define("not_found_hit", {
    id: model.id({ prefix: "nfh" }).primaryKey(),
    /** Locale-free site path, as `normalizeHitPath` (src/lib/not-found-log.ts) returns it. */
    path: model.text(),
    /** UTC day, `YYYY-MM-DD`. */
    day: model.text(),
    count: model.number().default(1),
    last_seen: model.dateTime(),
    /** Host of the page that linked here (last one seen that day), or null. */
    referrer: model.text().nullable(),
  })
  .indexes([{ on: ["path", "day"], unique: true }, { on: ["day"] }]);
