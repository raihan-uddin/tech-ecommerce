import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";

// What still needs a stock location (issue 2027): with any of these it can't be deleted. Medusa
// itself deletes it without a question and leaves the stock, the reservations and the parcels.

export type LocationUse = {
  name: string;
  /** A sales channel sells from this location only. */
  only_selling: boolean;
  /** The store's default location: the catalogue import puts new stock here. */
  is_default: boolean;
  /** Stock items with a quantity here. */
  stock: number;
  reservations: number;
  /** Packed and not handed over: cancelling one puts its stock back here. */
  parcels: number;
  /** Not (all) received: their stock comes in here. A customer's own request is `open`. */
  returns: number;
  /** Delivery, pickup and return options of this location. */
  options: number;
};

type Row = Record<Exclude<keyof LocationUse, "name" | "only_selling" | "is_default">, string> & {
  name: string;
  only_selling: boolean;
  is_default: boolean;
};
type Pg = { raw(sql: string, bindings: unknown[]): Promise<{ rows: Row[] }> };

/** `null`: there is no such location, or it is deleted already. */
export async function locationUse(
  container: MedusaContainer,
  id: string,
): Promise<LocationUse | null> {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const { rows } = await pg.raw(
    `select l.name,
            exists (select 1 from sales_channel_stock_location mine
                      join sales_channel c on c.id = mine.sales_channel_id and c.deleted_at is null
                     where mine.stock_location_id = l.id and mine.deleted_at is null
                       and not exists (select 1 from sales_channel_stock_location other
                                         join stock_location s
                                           on s.id = other.stock_location_id and s.deleted_at is null
                                        where other.sales_channel_id = mine.sales_channel_id
                                          and other.stock_location_id <> l.id
                                          and other.deleted_at is null)) as only_selling,
            exists (select 1 from store
                     where default_location_id = l.id and deleted_at is null) as is_default,
            (select count(*) from inventory_level
              where location_id = l.id and deleted_at is null and stocked_quantity <> 0) as stock,
            (select count(*) from reservation_item
              where location_id = l.id and deleted_at is null) as reservations,
            (select count(*) from fulfillment
              where location_id = l.id and deleted_at is null and shipped_at is null
                and delivered_at is null and canceled_at is null) as parcels,
            (select count(*) from "return"
              where location_id = l.id and deleted_at is null and canceled_at is null
                and status in ('open', 'requested', 'partially_received')) as returns,
            (select count(*) from location_fulfillment_set f
               join service_zone z
                 on z.fulfillment_set_id = f.fulfillment_set_id and z.deleted_at is null
               join shipping_option o on o.service_zone_id = z.id and o.deleted_at is null
              where f.stock_location_id = l.id and f.deleted_at is null) as options
       from stock_location l
      where l.id = ? and l.deleted_at is null`,
    [id],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    name: row.name,
    only_selling: row.only_selling,
    is_default: row.is_default,
    stock: Number(row.stock),
    reservations: Number(row.reservations),
    parcels: Number(row.parcels),
    returns: Number(row.returns),
    options: Number(row.options),
  };
}

/** Why the location can't be deleted and what to do first, EN / BN; `null` when nothing needs it. */
export function locationInUse(use: LocationUse): string | null {
  const why: [boolean | number, string, string][] = [
    [
      use.only_selling,
      "The shop sells only from here: connect another location first.",
      "শপ শুধু এখান থেকেই বিক্রি করে: আগে অন্য একটি লোকেশন যুক্ত করুন।",
    ],
    [
      use.is_default,
      "It is the default location: choose another one first (Settings → Store → Default location).",
      "এটি ডিফল্ট লোকেশন: আগে অন্য একটি বেছে নিন (Settings → Store → Default location)।",
    ],
    [
      use.reservations,
      `Reservations: ${use.reservations} (pack, cancel or move).`,
      `রিজার্ভেশন: ${use.reservations}টি (প্যাক বা বাতিল করুন, অথবা সরান)।`,
    ],
    [
      use.parcels,
      `Packed parcels: ${use.parcels} (send or cancel).`,
      `প্যাক করা পার্সেল: ${use.parcels}টি (পাঠান বা বাতিল করুন)।`,
    ],
    [
      use.returns,
      `Open returns: ${use.returns} (receive or cancel).`,
      `চলমান রিটার্ন: ${use.returns}টি (গ্রহণ বা বাতিল করুন)।`,
    ],
    [
      use.stock,
      `Products with stock: ${use.stock} (move it or set it to 0).`,
      `স্টক আছে এমন পণ্য: ${use.stock}টি (স্টক সরান বা 0 করুন)।`,
    ],
    [
      use.options,
      `Delivery, pickup and return options: ${use.options} (set up elsewhere, then delete here).`,
      `ডেলিভারি, পিকআপ ও রিটার্ন অপশন: ${use.options}টি (অন্য লোকেশনে সেট করে এখান থেকে মুছুন)।`,
    ],
  ];
  const now = why.filter(([needed]) => needed);
  if (!now.length) return null;
  const en = [`“${use.name}” was not deleted: it is still in use.`, ...now.map((w) => w[1])];
  const bn = [`“${use.name}” মোছা হয়নি: এটি এখনো ব্যবহার হচ্ছে।`, ...now.map((w) => w[2])];
  return `${en.join(" ")} / ${bn.join(" ")}`;
}
