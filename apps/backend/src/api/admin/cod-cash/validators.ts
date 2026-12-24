import { z } from "@medusajs/framework/zod";
import { MAX_COD_BATCH } from "../../../lib/cod-cash";

/** `amount` is what the list showed: an order that changed since is not recorded. */
export const ReceiveCodCashBody = z
  .object({
    orders: z
      .array(
        z
          .object({ order_id: z.string().min(1).max(64), amount: z.number().int().positive() })
          .strict(),
      )
      .min(1)
      .max(MAX_COD_BATCH),
  })
  .strict();
