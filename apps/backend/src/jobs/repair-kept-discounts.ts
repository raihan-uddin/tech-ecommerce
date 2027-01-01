import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { repairKeptDiscounts } from "../lib/payments/kept-discount";
import { failureOf } from "../lib/db-failure";

/** Coupons of online payments (issue 1814): finishes what a stop of the server left behind. */
export default async function repairKeptDiscountsJob(container: MedusaContainer) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    const n = await repairKeptDiscounts(container);
    if (n) logger.info(`[payments] coupons of ${n} order(s) looked at again`);
  } catch (err) {
    logger.error(`[payments] coupon repair failed: ${failureOf(err)}`);
  }
}

export const config = { name: "repair-kept-discounts", schedule: "*/10 * * * *" };
