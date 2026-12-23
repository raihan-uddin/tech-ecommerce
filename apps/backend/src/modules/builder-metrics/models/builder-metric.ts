import { model } from "@medusajs/framework/utils";

// The Package Builder's anonymous daily counter (issue 569, owner decision 23 Dec 2026): one row
// per day, builder and event, with how often it happened. A count only: no visitor or session id,
// no IP, no browser, no cookie, no free text. The keys are a fixed list (src/lib/builder/insights.ts).
export const BuilderMetric = model
  .define("builder_metric", {
    id: model.id({ prefix: "bmet" }).primaryKey(),
    /** Day in Asia/Dhaka, `YYYY-MM-DD`. */
    day: model.text(),
    /** `cctv` or `quick_quote`. */
    kind: model.text(),
    /** `start`, `step_2` … `step_7`, `quote_pdf`, `complete`. */
    event: model.text(),
    count: model.number().default(1),
  })
  .indexes([{ on: ["day", "kind", "event"], unique: true }]);
