import type { MedusaContainer } from "@medusajs/framework/types";
import {
  ContainerRegistrationKeys,
  generateEntityId,
  MedusaError,
  Modules,
} from "@medusajs/framework/utils";
import { stockChanged } from "../workflows/stock/stock-changed";
import { actorEmail, recordAuditInTransaction, type AuditActor } from "./audit/record";
import { cashOutBefore, openWhatIsOwed, readCash, wentDown } from "./cash-payment";
import {
  activeProvider,
  bookingOf,
  bookingUnderWay,
  type FulfilmentRow,
} from "./courier-api/booking";
import { JOB_ALERT } from "./job-alerts";
import {
  LOCATION_GONE,
  LOCATION_UNKNOWN,
  NOT_ON_ITS_WAY,
  ORDER_CHANGED,
  OTHER_BEING_BOOKED,
  RETURN_OPEN,
  STILL_BOOKED,
  type NotArrived,
  type NotArrivedMark,
} from "./not-arrived";
import { parcelState } from "./parcel-state";
import { withStockLock } from "./stock-lock";
import {
  inStockTransaction,
  lockLevels,
  setStocked,
  type StockTransaction,
} from "./stock-transaction";

// A parcel that was sent and never delivered (issue 1965): it came back, or it is lost. Medusa has
// no step back from "shipped". The parcel is closed, its products are "to pack" on the order again
// and reserved again, and with goods that can be sold again the units are back in the stock: all
// of it in one database transaction, or nothing. No money is recorded or refunded: a closed parcel
// holds no cash (lib/courier-api/booking.ts), so what is owed is open for the next parcel.

/** Nothing was written. The route answers 409 with the code and the sentence. */
export class NotArrivedRefused extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

type OrderRow = {
  id: string;
  fulfillments?: (Omit<FulfilmentRow, "items"> & {
    location_id?: string | null;
    items?: {
      line_item_id?: string | null;
      inventory_item_id?: string | null;
      quantity: number;
      title?: string | null;
      sku?: string | null;
    }[];
  })[];
  items?: {
    id: string;
    variant?: {
      allow_backorder?: boolean | null;
      inventory_items?: { inventory_item_id: string; required_quantity: number }[] | null;
    } | null;
  }[];
};

const raw = (value: number) => JSON.stringify({ value: String(value), precision: 20 });

/** Reserves units for an order line again: on its reservation, which packing reads, or a new one. */
async function reserve(
  trx: StockTransaction,
  r: {
    line_item_id: string;
    inventory_item_id: string;
    location_id: string;
    units: number;
    allow_backorder: boolean;
  },
) {
  const { rows } = await trx.raw(
    `select id, location_id, quantity from reservation_item
      where line_item_id = ? and inventory_item_id = ? and deleted_at is null
      order by created_at, id limit 1 for update`,
    [r.line_item_id, r.inventory_item_id],
  );
  const present = rows[0] as { id: string; location_id: string; quantity: unknown } | undefined;
  const location_id = present?.location_id ?? r.location_id;
  if (present) {
    const quantity = Number(present.quantity) + r.units;
    await trx.raw(
      `update reservation_item set quantity = ?, raw_quantity = ?::jsonb, updated_at = now()
        where id = ?`,
      [quantity, raw(quantity), present.id],
    );
  } else {
    await trx.raw(
      `insert into reservation_item (id, line_item_id, inventory_item_id, location_id, quantity,
         raw_quantity, allow_backorder)
       values (?, ?, ?, ?, ?, ?::jsonb, ?)`,
      [
        generateEntityId(undefined, "resitem"),
        r.line_item_id,
        r.inventory_item_id,
        location_id,
        r.units,
        raw(r.units),
        r.allow_backorder,
      ],
    );
  }
  const [level] = await lockLevels(trx, r.inventory_item_id, [location_id]);
  const reserved = level!.reserved + r.units;
  await trx.raw(
    `update inventory_level set reserved_quantity = ?, raw_reserved_quantity = ?::jsonb,
       updated_at = now()
      where inventory_item_id = ? and location_id = ? and deleted_at is null`,
    [reserved, raw(reserved), r.inventory_item_id, location_id],
  );
  return location_id;
}

/**
 * The courier's API still says that it brings the parcel, so the booking must be cancelled there
 * first. Not once the parcel is coming back or is lost, which a courier cannot cancel any more, nor
 * when nobody tells us: a parcel booked by hand, or a courier that is switched off.
 */
async function courierStillBrings(container: MedusaContainer, f: Pick<FulfilmentRow, "metadata">) {
  const booking = bookingOf(f);
  if (!booking || ["returning", "returned", "cancelled"].includes(booking.status)) return false;
  // No courier's status list has "lost": it stays in the courier's own words.
  if (/lost|damage|missing/i.test(booking.raw_status ?? "")) return false;
  return !!(await activeProvider(container, booking.courier));
}

type Input = NotArrived & {
  order_id: string;
  fulfillment_id: string;
  /** Where the goods are now; needed only when the parcel's own location was deleted. */
  location_id?: string | undefined;
  actor: AuditActor;
};

/**
 * Closes a parcel that did not arrive. Call it under the order's lock, with no change open on the
 * order. It waits for a courier's status that is being saved on the parcel (`refreshStatus`), and
 * takes the stock lock (409 when that is busy).
 */
export async function closeNotArrived(container: MedusaContainer, input: Input) {
  const closed = await container
    .resolve(Modules.LOCKING)
    .execute(`courier-status:${input.fulfillment_id}`, () => close(container, input), {
      timeout: 10,
    });
  await openWhatNextParcelCollects(container, input);
  return closed;
}

/** The owner gets this line by email (infra/scripts/log-alerts.sh): the record id only. */
export const notLowered = (orderId: string) =>
  `${JOB_ALERT} cash payment not lowered after a parcel was closed or cancelled: ids=${orderId}`;

/**
 * After a parcel was closed, or its booking cancelled at the courier: the order's total may have gone
 * down while it was out with more to collect. That amount stayed open; now the next parcel collects what
 * is owed. Not while another parcel is out with cash, or brought cash that is not recorded yet: then staff
 * say what came in. Is the amount still too high after it (our records or an online payment are not clear,
 * or an error), then the owner gets an email. The caller holds the order's lock. Never throws: the change before it is saved by now.
 */
export async function openWhatNextParcelCollects(
  container: MedusaContainer,
  { order_id, actor }: Pick<Input, "order_id" | "actor">,
) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    const cash = await readCash(container, order_id);
    if (!cash) return;
    const out = cashOutBefore(cash);
    if (out) return;
    if (out === 0) await openWhatIsOwed(container, order_id, actor);
    const after = await readCash(container, order_id);
    if (after && wentDown(after)) logger.error(notLowered(order_id));
  } catch (err) {
    logger.error(notLowered(order_id));
    // The name only: a database error can hold the values of the query.
    logger.error(`[not-arrived] cash of ${order_id} not looked at: ${(err as Error).name}`);
  }
}

async function close(container: MedusaContainer, input: Input) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const { data } = await query.graph({
    entity: "order",
    fields: [
      "id",
      "fulfillments.id",
      "fulfillments.location_id",
      "fulfillments.shipped_at",
      "fulfillments.delivered_at",
      "fulfillments.canceled_at",
      "fulfillments.metadata",
      "fulfillments.items.line_item_id",
      "fulfillments.items.inventory_item_id",
      "fulfillments.items.quantity",
      "fulfillments.items.title",
      "fulfillments.items.sku",
      "items.id",
      "items.variant.allow_backorder",
      "items.variant.inventory_items.inventory_item_id",
      "items.variant.inventory_items.required_quantity",
    ],
    filters: { id: input.order_id },
  });
  const order = data[0] as unknown as OrderRow | undefined;
  const parcels = order?.fulfillments ?? [];
  const parcel = parcels.find((f) => f.id === input.fulfillment_id);
  if (!order || !parcel) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, "This order has no such parcel");
  }
  if (parcelState(parcel) !== "on_the_way") {
    throw new NotArrivedRefused("not_on_its_way", NOT_ON_ITS_WAY);
  }
  if (parcels.some((f) => !f.canceled_at && !f.delivered_at && bookingUnderWay(f))) {
    throw new NotArrivedRefused("being_booked", OTHER_BEING_BOOKED);
  }
  if (await courierStillBrings(container, parcel)) {
    throw new NotArrivedRefused("still_booked", STILL_BOOKED);
  }

  const asked = input.location_id ?? parcel.location_id;
  const [location] = asked
    ? await container
        .resolve(Modules.STOCK_LOCATION)
        .listStockLocations({ id: asked }, { select: ["id"], take: 1 })
    : [];
  if (!location) {
    throw input.location_id
      ? new NotArrivedRefused("location_unknown", LOCATION_UNKNOWN)
      : new NotArrivedRefused("location_gone", LOCATION_GONE);
  }

  // One row for each inventory item of a line: a set has several.
  const goods = (parcel.items ?? []).flatMap((i) => {
    if (!i.line_item_id) return [];
    const variant = order.items?.find((l) => l.id === i.line_item_id)?.variant;
    const part = variant?.inventory_items?.find((p) => p.inventory_item_id === i.inventory_item_id);
    return [
      {
        line_item_id: i.line_item_id,
        inventory_item_id: i.inventory_item_id ?? null,
        units: Number(i.quantity),
        ordered: Number(i.quantity) / Number(part?.required_quantity ?? 1),
        allow_backorder: !!variant?.allow_backorder,
        title: i.title ?? null,
        sku: i.sku ?? null,
      },
    ];
  });
  const lines = new Map(goods.map((g) => [g.line_item_id, g.ordered]));
  const stock = goods
    .flatMap((g) => (g.inventory_item_id ? [{ ...g, inventory_item_id: g.inventory_item_id }] : []))
    .sort((a, b) => (a.inventory_item_id < b.inventory_item_id ? -1 : 1));
  const items = [...new Set(stock.map((g) => g.inventory_item_id))];
  const back = input.result === "came_back" && input.sellable;
  const others = parcels.filter((f) => f !== parcel).map(parcelState);
  const email = await actorEmail(container, input.actor.user_id);
  const at = new Date().toISOString();
  const mark: NotArrivedMark = { result: input.result, at };
  const locations = new Set([location.id]);

  await withStockLock(container, items, () =>
    inStockTransaction(container, async (trx) => {
      const { rows: closed } = await trx.raw(
        `update fulfillment set canceled_at = ?, updated_at = now(),
           metadata = coalesce(metadata, '{}'::jsonb) || ?::jsonb
          where id = ? and shipped_at is not null and delivered_at is null and canceled_at is null
            and deleted_at is null
          returning id`,
        [at, JSON.stringify({ not_arrived: mark }), parcel.id],
      );
      if (!closed.length) throw new NotArrivedRefused("not_on_its_way", NOT_ON_ITS_WAY);

      for (const [line, units] of [...lines].sort()) {
        const { rows } = await trx.raw(
          `select oi.id, oi.fulfilled_quantity, oi.shipped_quantity, oi.delivered_quantity,
                  oi.return_requested_quantity + oi.return_received_quantity
                    + oi.return_dismissed_quantity as returns
             from order_item oi
             join "order" o on o.id = oi.order_id and o.version = oi.version
            where oi.order_id = ? and oi.item_id = ? and oi.deleted_at is null
              for update of oi`,
          [order.id, line],
        );
        const row = rows[0];
        const packed = Number(row?.fulfilled_quantity ?? 0) - units;
        const shipped = Number(row?.shipped_quantity ?? 0) - units;
        if (!row || packed < 0 || shipped < Number(row.delivered_quantity)) {
          throw new NotArrivedRefused("order_changed", ORDER_CHANGED);
        }
        if (shipped < Number(row.returns)) throw new NotArrivedRefused("return_open", RETURN_OPEN);
        await trx.raw(
          `update order_item set fulfilled_quantity = ?, raw_fulfilled_quantity = ?::jsonb,
             shipped_quantity = ?, raw_shipped_quantity = ?::jsonb, updated_at = now()
            where id = ?`,
          [packed, raw(packed), shipped, raw(shipped), row.id],
        );
      }

      for (const g of stock) {
        const [level] = await lockLevels(trx, g.inventory_item_id, [location.id]);
        // Also for a location without a level of this product yet: the reservation needs one.
        if (back || !level!.id) {
          await setStocked(trx, level!, level!.stocked + (back ? g.units : 0));
        }
        locations.add(await reserve(trx, { ...g, location_id: location.id }));
      }

      // The order's own steps (packed, out for delivery, the day) were about this parcel, unless
      // another one is out; one that is only packed keeps "packed".
      if (!others.includes("on_the_way")) {
        const cleared = {
          out_for_delivery_at: null,
          out_for_delivery_by: null,
          eta: null,
          ...(!others.includes("packed") && { packed_at: null, packed_by: null }),
        };
        await trx.raw(
          `update "order" set updated_at = now(),
             metadata = jsonb_set(metadata, '{tracking}', (metadata -> 'tracking') || ?::jsonb)
            where id = ? and jsonb_typeof(metadata -> 'tracking') = 'object'`,
          [JSON.stringify(cleared), order.id],
        );
      }

      await recordAuditInTransaction(
        trx,
        {
          actor: input.actor,
          action: input.result === "lost" ? "order.parcel_lost" : "order.parcel_came_back",
          entity_type: "order",
          entity_id: order.id,
          before: { fulfillment_id: parcel.id, state: "on_the_way" },
          after: {
            fulfillment_id: parcel.id,
            ...(input.result === "came_back" && { sellable: input.sellable }),
            note: input.note ?? null,
            location_id: location.id,
            products: goods.map(({ title, sku, units }) => ({
              title,
              sku,
              units,
              back_in_stock: back ? units : 0,
            })),
          },
        },
        email,
      );
    }),
  );
  for (const inventory_item_id of items) {
    await stockChanged(container, { inventory_item_id, location_id: [...locations] });
  }
  return { result: input.result, location_id: location.id };
}
