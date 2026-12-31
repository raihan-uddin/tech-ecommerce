import type { EntityManager } from "@medusajs/framework/mikro-orm/knex";
import type { Context } from "@medusajs/framework/types";
import { InjectManager, MedusaContext, MedusaService } from "@medusajs/framework/utils";
import { ShipmentEvent, type StaffEventStatus } from "./models/shipment-event";

export type NewEvent = {
  id: string;
  fulfillment_id: string;
  status: StaffEventStatus | null;
  branch: string | null;
  note: string | null;
  note_public: boolean;
  happened_at: Date;
  created_by: string | null;
};
export type CurrentEvent = { fulfillment_id: string; status: StaffEventStatus; happened_at: Date };

class ShippingModuleService extends MedusaService({ ShipmentEvent }) {
  /** Adds an event; false when a row with this id is there already (nothing is written). */
  @InjectManager()
  async insertEvent(
    e: NewEvent,
    @MedusaContext() sharedContext: Context<EntityManager> = {},
  ): Promise<boolean> {
    const rows = await sharedContext.manager!.execute<{ id: string }[]>(
      `insert into "shipment_event" ("id", "fulfillment_id", "status", "branch", "note", "note_public",
                                     "happened_at", "created_by")
       values (?, ?, ?, ?, ?, ?, ?, ?) on conflict ("id") do nothing returning "id"`,
      [
        e.id,
        e.fulfillment_id,
        e.status,
        e.branch,
        e.note,
        e.note_public,
        e.happened_at.toISOString(),
        e.created_by,
      ],
    );
    return rows.length > 0;
  }

  /** The newest status event of each parcel that has one (withdrawn ones left out), in one query. */
  @InjectManager()
  async currentEvents(
    fulfillmentIds: string[],
    @MedusaContext() sharedContext: Context<EntityManager> = {},
  ): Promise<CurrentEvent[]> {
    if (!fulfillmentIds.length) return [];
    return sharedContext.manager!.execute<CurrentEvent[]>(
      `select distinct on ("fulfillment_id") "fulfillment_id", "status", "happened_at"
         from "shipment_event"
        where "fulfillment_id" in (${fulfillmentIds.map(() => "?").join(", ")})
          and "status" is not null and "deleted_at" is null
        order by "fulfillment_id", "happened_at" desc, "created_at" desc`,
      fulfillmentIds,
    );
  }
}

export default ShippingModuleService;
