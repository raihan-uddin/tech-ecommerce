import { z } from "@medusajs/framework/zod";
import { expectedCash, MAX_COD_BATCH } from "../../../lib/cod-cash";

/**
 * `amount` is what the list showed: an order that changed since is not recorded. `cash`: what staff
 * counted; a difference to the orders' total needs a `reason` (issue 2088).
 */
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
    cash: z
      .object({
        in_hand: z.number().int().nonnegative(),
        reason: z.string().trim().min(3).max(200).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine(({ orders, cash }) => !cash || !!cash.reason || cash.in_hand === expectedCash(orders), {
    path: ["cash", "reason"],
    message:
      "Write why the cash in hand differs from the total. / ক্যাশ কেন মোটের সাথে মিলছে না, তা লিখুন।",
  });
