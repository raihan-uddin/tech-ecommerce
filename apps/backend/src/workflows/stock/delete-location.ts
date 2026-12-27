import { createWorkflow, transform } from "@medusajs/framework/workflows-sdk";
import {
  deleteStockLocationsWorkflow,
  linkSalesChannelsToStockLocationWorkflow,
  useQueryGraphStep,
} from "@medusajs/medusa/core-flows";

/**
 * Deletes a stock location (issue 2027): off its sales channels first, then Medusa's own delete.
 * Medusa's delete alone removes the location before its links, and in between the shop still
 * sells from a location that is gone. When the delete fails, the links come back.
 */
export const deleteLocationWorkflow = createWorkflow(
  "delete-location",
  (input: { location_id: string }) => {
    const { data: links } = useQueryGraphStep({
      entity: "sales_channel_location",
      fields: ["sales_channel_id"],
      filters: { stock_location_id: input.location_id },
    });
    linkSalesChannelsToStockLocationWorkflow.runAsStep({
      input: transform({ input, links }, ({ input, links }) => ({
        id: input.location_id,
        remove: (links as { sales_channel_id: string }[]).map((l) => l.sales_channel_id),
      })),
    });
    deleteStockLocationsWorkflow.runAsStep({
      input: transform({ input }, ({ input }) => ({ ids: [input.location_id] })),
    });
  },
);
