import type { ExecArgs } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { recordAuditWithRetry } from "../lib/audit/record";
import { bookCaptures } from "../lib/capture-cash";
import { withOrderMetadataLock } from "../lib/order-metadata";

/**
 * `medusa exec ./src/scripts/book-recorded-cash.ts <order number> [<order number> …]`
 *
 * For an order whose cash is recorded on the payment but not in the order's own balance, so that it
 * still asks for the money: adds it to the balance. Records no new money and refunds nothing; a
 * second run changes nothing. Which orders, and what to look at first:
 * docs/runbooks/half-cancelled-orders.md, section 5.
 */
export default async function bookRecordedCash({ container, args }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  if (!args.length || args.some((n) => !/^\d+$/.test(n))) {
    throw new Error("Usage: book-recorded-cash <order number> [<order number> ...]");
  }
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: ["id", "display_id"],
    filters: { display_id: args.map(Number) } as never,
  });
  for (const number of args) {
    const order = data.find((o) => o.display_id === Number(number));
    if (!order) {
      logger.info(`Order ${number}: not found.`);
      continue;
    }
    const added = await withOrderMetadataLock(container, order.id, () =>
      bookCaptures(container, order.id),
    );
    if (added) {
      await recordAuditWithRetry(container, {
        actor: { user_id: null, role: null },
        source: "system",
        action: "payment.balance_corrected",
        entity_type: "order",
        entity_id: order.id,
        after: { added },
      });
    }
    logger.info(
      added
        ? `Order ${number}: ${added} taka added to its balance.`
        : `Order ${number}: nothing added.`,
    );
  }
}
