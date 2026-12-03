import type { MedusaRequest } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import {
  COD_CALLS,
  DELIVERIES,
  loadQueue,
  matchesFilters,
  PAYMENTS,
  TABS,
} from "../../../lib/order-queue";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date like 2026-12-10");

export const QueueQuery = z.object({
  tab: z.enum(TABS).default("all"),
  payment: z.enum(PAYMENTS).optional(),
  cod_call: z.enum(COD_CALLS).optional(),
  delivery: z.enum(DELIVERIES).optional(),
  district: z.string().min(1).max(100).optional(),
  from: day.optional(),
  to: day.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/**
 * The queue for this request's filters: `filtered` has every filter but the status tab (the tab
 * counts are made from it), `rows` is the chosen tab.
 */
export async function queueFor(req: MedusaRequest) {
  const parsed = QueueQuery.safeParse(req.query);
  if (!parsed.success) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, z.prettifyError(parsed.error));
  }
  const query = parsed.data;
  const { rows: all, capped } = await loadQueue(req.scope, query);
  const filtered = all.filter((r) => matchesFilters(r, query));
  const rows = query.tab === "all" ? filtered : filtered.filter((r) => r.status === query.tab);
  return { query, all, filtered, rows, capped };
}
