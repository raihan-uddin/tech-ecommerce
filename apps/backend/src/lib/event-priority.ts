/**
 * Bulk catalogue events wait behind everything else (issue 2105). An import or a stock count
 * sends thousands of them at once; with Medusa's one priority for all (100) an order, payment,
 * staff or email event sent meanwhile waited for the whole import. A lower number goes first;
 * `order.placed` has 10 (Medusa). A sale's reservation events are not in the list: a product
 * that sold out during an import must show as sold out soon (see SALE below).
 */
export const BULK_EVENT_PRIORITY = 1000;

const BULK =
  /^(product\.|product-(variant|category|option|tag|type|collection)\.|inventory-item\.|inventory-level\.|inventory\.inventory-(item|level)\.|price-list\.)/;

/**
 * A sale's reservation events. The inventory module sends them as "internal", which Medusa puts
 * at the very end (2,097,151), behind a whole import: they get the normal priority.
 */
const SALE = /^inventory\.reservation-item\./;
const NORMAL_EVENT_PRIORITY = 100;

/** The priority for an event whose emitter set none; undefined = Medusa's own choice. */
export function eventPriority(name: string): number | undefined {
  if (SALE.test(name)) return NORMAL_EVENT_PRIORITY;
  return BULK.test(name) ? BULK_EVENT_PRIORITY : undefined;
}
