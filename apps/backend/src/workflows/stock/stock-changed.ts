import type { MedusaContainer } from "@medusajs/framework/types";
import {
  ContainerRegistrationKeys,
  InventoryLevelWorkflowEvents,
  Modules,
} from "@medusajs/framework/utils";

/**
 * Stock written with SQL (`inStockTransaction`) sends no events. Call this after the commit: it
 * sends the two that Medusa sends for a stock edit, the inventory module's, for the search index
 * and the shop pages (subscribers/search-sync.ts), and the workflow's, for the back-in-stock
 * notices. The stock is saved by then, so an error here is only logged. What a failure or a server
 * stop loses is repaired: the `retry-failed-emails` job sends the notices, `search-reindex` repairs
 * the search at night, and pages renew by their own age.
 */
export async function stockChanged(
  container: MedusaContainer,
  where: { inventory_item_id: string; location_id: string[] },
) {
  try {
    const levels = await container
      .resolve(Modules.INVENTORY)
      .listInventoryLevels(where, { select: ["id"] });
    await container
      .resolve(Modules.EVENT_BUS)
      .emit(
        ["inventory.inventory-level.updated", InventoryLevelWorkflowEvents.UPDATED].flatMap(
          (name) => levels.map(({ id }) => ({ name, data: { id } })),
        ),
      );
  } catch (err) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(
        `[stock] saved, but the shop pages, search and notices were not told (inventory item ` +
          `${where.inventory_item_id}): ${(err as Error).message}`,
      );
  }
}
