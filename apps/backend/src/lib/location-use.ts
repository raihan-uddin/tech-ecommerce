import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";

// What still needs a stock location (issue 2027): with any of these it can't be deleted. Medusa
// itself deletes it without a question and leaves the stock, the reservations and the parcels.

export type LocationUse = {
  name: string;
  /** A sales channel sells from this location only. */
  only_selling: boolean;
  /** Stock items with a quantity here. */
  stock: number;
  reservations: number;
  /** Packed and not handed over: cancelling one puts its stock back here. */
  parcels: number;
  /** Asked for and not (all) received: their stock comes in here. */
  returns: number;
  /** Delivery, pickup and return options of this location. */
  options: number;
};

type Row = Record<Exclude<keyof LocationUse, "name" | "only_selling">, string> & {
  name: string;
  only_selling: boolean;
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
            (select count(*) from inventory_level
              where location_id = l.id and deleted_at is null and stocked_quantity <> 0) as stock,
            (select count(*) from reservation_item
              where location_id = l.id and deleted_at is null) as reservations,
            (select count(*) from fulfillment
              where location_id = l.id and deleted_at is null and shipped_at is null
                and delivered_at is null and canceled_at is null) as parcels,
            (select count(*) from "return"
              where location_id = l.id and deleted_at is null
                and status in ('requested', 'partially_received')) as returns,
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
      "It is the only location the shop sells from: first connect another location to the sales channel.",
      "শপ শুধু এই লোকেশন থেকেই বিক্রি করে: আগে অন্য একটি লোকেশন সেলস চ্যানেলে যুক্ত করুন।",
    ],
    [
      use.reservations,
      `Reservations here: ${use.reservations}. First pack or cancel those orders, or move the reservations to another location.`,
      `এখানে রিজার্ভেশন: ${use.reservations}টি। আগে সেই অর্ডারগুলো প্যাক বা বাতিল করুন, অথবা রিজার্ভেশনগুলো অন্য লোকেশনে সরান।`,
    ],
    [
      use.parcels,
      `Packed parcels not handed over yet: ${use.parcels}. First mark them as shipped or delivered, or cancel them.`,
      `প্যাক করা, কিন্তু এখনো হস্তান্তর হয়নি এমন পার্সেল: ${use.parcels}টি। আগে সেগুলো শিপড বা ডেলিভারড হিসেবে চিহ্নিত করুন, অথবা বাতিল করুন।`,
    ],
    [
      use.returns,
      `Returns not received yet: ${use.returns}. First receive or cancel them.`,
      `এখনো গ্রহণ করা হয়নি এমন রিটার্ন: ${use.returns}টি। আগে সেগুলো গ্রহণ বা বাতিল করুন।`,
    ],
    [
      use.stock,
      `Products with stock here: ${use.stock}. First move the stock to another location, or set it to 0.`,
      `এখানে স্টক আছে এমন পণ্য: ${use.stock}টি। আগে স্টক অন্য লোকেশনে সরান, অথবা 0 করুন।`,
    ],
    [
      use.options,
      `Delivery, pickup or return options here: ${use.options}. First set up the ones you need at another location, then delete them here.`,
      `এখানে ডেলিভারি, পিকআপ বা রিটার্ন অপশন: ${use.options}টি। যেগুলো লাগবে, আগে অন্য লোকেশনে সেট করুন, তারপর এখান থেকে মুছুন।`,
    ],
  ];
  const now = why.filter(([needed]) => needed);
  if (!now.length) return null;
  return (
    [`“${use.name}” is still in use and can't be deleted.`, ...now.map(([, en]) => en)].join(" ") +
    " / " +
    [`“${use.name}” এখনো ব্যবহার হচ্ছে, তাই মোছা যাবে না।`, ...now.map(([, , bn]) => bn)].join(" ")
  );
}
