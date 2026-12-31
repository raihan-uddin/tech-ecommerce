import type { MedusaContainer } from "@medusajs/framework/types";
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { didNotArrive } from "./parcel-state";
import { paymentFeeOf } from "./settings/schemas";
import { stockShortOf, USE_RESERVED } from "./stock-short";

// Where an order is packed (issue 1779): at the stock location that holds its reservations.
// Medusa's own "Create fulfillment" form starts with the shipping option's location, takes the
// stock off whatever location it is given and removes the reservation at the other one. With one
// stock location the two are always the same.

export type PackingLine = {
  id: string;
  title: string;
  /** Units not packed yet. */
  quantity: number;
  /** Medusa packs products with and without delivery in separate parcels. */
  requires_shipping: boolean;
  /** Where its stock is reserved: one, more for a set with parts in two places, none untracked. */
  location_ids: string[];
  /** Units that are not on the shelf any more (`unitsShort`), on an order with a parcel that did not arrive. */
  short: number;
};
export type PackingPlan = {
  lines: PackingLine[];
  /** `name: null`: the location was deleted. */
  locations: { id: string; name: string | null }[];
  /** The location Medusa's own form starts with; null when the order has no delivery option. */
  form_location_id: string | null;
  /** Staff let it take pieces that other orders have reserved (issue 2169). */
  uses_reserved: boolean;
};

type OrderRow = {
  metadata?: Record<string, unknown> | null;
  items?: ({
    id: string;
    title?: string | null;
    product_title?: string | null;
    quantity: unknown;
    requires_shipping?: boolean | null;
    metadata?: unknown;
    detail?: { fulfilled_quantity?: unknown } | null;
  } | null)[];
  shipping_methods?: ({ shipping_option_id?: string | null } | null)[];
  fulfillments?: { shipped_at?: unknown; canceled_at?: unknown }[];
};

/**
 * How many units of these order lines the shop does not have where they are reserved (issue 1965):
 * products of a lost or damaged parcel are reserved for the order again, also when none are left.
 * Medusa would pack them all the same and count the stock below zero. By line id, only lines that
 * are short; products that may be sold without stock never are.
 */
export async function unitsShort(
  container: MedusaContainer,
  lines: { id: string; quantity: number }[],
): Promise<Map<string, number>> {
  const short = new Map<string, number>();
  if (!lines.length) return short;
  const inventory = container.resolve(Modules.INVENTORY);
  const reserved = await inventory.listReservationItems(
    { line_item_id: lines.map((l) => l.id) },
    {
      select: ["line_item_id", "inventory_item_id", "location_id", "quantity", "allow_backorder"],
      take: null,
    },
  );
  const levels = await inventory.listInventoryLevels(
    { inventory_item_id: [...new Set(reserved.map((r) => r.inventory_item_id))] },
    { select: ["inventory_item_id", "location_id", "stocked_quantity"], take: null },
  );
  for (const r of reserved) {
    const line = lines.find((l) => l.id === r.line_item_id);
    if (!line || r.allow_backorder) continue;
    const level = levels.find(
      (l) => l.inventory_item_id === r.inventory_item_id && l.location_id === r.location_id,
    );
    const needed = Number(r.quantity);
    const missing = needed - Math.max(0, Number(level?.stocked_quantity ?? 0));
    if (missing <= 0) continue;
    // A set needs several units of a part for one product.
    const products = Math.ceil((missing * line.quantity) / needed);
    short.set(line.id, Math.max(products, short.get(line.id) ?? 0));
  }
  return short;
}

/** The lines of an order still to pack and the locations their stock is reserved at. */
export async function packingPlan(
  container: MedusaContainer,
  orderId: string,
): Promise<PackingPlan | null> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const { data } = await query.graph({
    entity: "order",
    fields: [
      "metadata",
      "items.id",
      "items.title",
      "items.product_title",
      "items.quantity",
      "items.requires_shipping",
      "items.metadata",
      "items.detail.fulfilled_quantity",
      "shipping_methods.shipping_option_id",
      "fulfillments.shipped_at",
      "fulfillments.canceled_at",
    ],
    filters: { id: orderId },
  });
  const order = data[0] as OrderRow | undefined;
  if (!order) return null;
  const open = (order.items ?? []).flatMap((i) => {
    // The online-payment fee line (issue 494) is no product: never packed.
    if (paymentFeeOf(i)) return [];
    const quantity = i ? Number(i.quantity) - Number(i.detail?.fulfilled_quantity ?? 0) : 0;
    return i && quantity > 0
      ? [
          {
            id: i.id,
            title: i.product_title ?? i.title ?? "",
            quantity,
            requires_shipping: !!i.requires_shipping,
          },
        ]
      : [];
  });
  const reserved = open.length
    ? await container
        .resolve(Modules.INVENTORY)
        .listReservationItems(
          { line_item_id: open.map((l) => l.id) },
          { select: ["line_item_id", "location_id"], take: null },
        )
    : [];
  const short = await unitsShort(container, order.fulfillments?.some(didNotArrive) ? open : []);
  const lines = open.map((l) => ({
    ...l,
    short: short.get(l.id) ?? 0,
    location_ids: [
      ...new Set(reserved.filter((r) => r.line_item_id === l.id).map((r) => r.location_id)),
    ].sort(),
  }));
  const ids = [...new Set(lines.flatMap((l) => l.location_ids))];
  const locations = ids.length
    ? await container
        .resolve(Modules.STOCK_LOCATION)
        .listStockLocations({ id: ids }, { select: ["id", "name"], take: null })
    : [];
  const option = order.shipping_methods?.[0]?.shipping_option_id;
  const { data: options } = option
    ? await query.graph({
        entity: "shipping_option",
        fields: ["service_zone.fulfillment_set.location.id"],
        filters: { id: option },
      })
    : { data: [] };
  const start = options[0] as
    | { service_zone?: { fulfillment_set?: { location?: { id?: string } | null } | null } | null }
    | undefined;
  return {
    lines,
    locations: ids.map((id) => ({ id, name: locations.find((l) => l.id === id)?.name ?? null })),
    form_location_id: start?.service_zone?.fulfillment_set?.location?.id ?? null,
    uses_reserved: !!order.metadata?.[USE_RESERVED],
  };
}

type Refusal = {
  code:
    | "reserved_elsewhere"
    | "split_locations"
    | "split_set"
    | "deleted_location"
    | "takes_reserved"
    | "short";
  message: string;
};

/**
 * The location to pack `itemIds` from, or why that cannot be done in one go. `undefined` when
 * nothing of them is reserved (untracked products): Medusa then decides as before.
 */
export function packingLocation(
  plan: PackingPlan,
  itemIds: string[],
  asked: string | undefined,
  orderId: string,
): { location_id: string } | { refusal: Refusal } | undefined {
  const lines = plan.lines.filter((l) => itemIds.includes(l.id) && l.location_ids.length);
  const places = [...new Set(lines.flatMap((l) => l.location_ids))];
  if (!places.length) return undefined;
  const nameIn = (deleted: string) => (id: string) =>
    plan.locations.find((l) => l.id === id)?.name ?? deleted;
  const en = nameIn("a deleted location");
  const bn = nameIn("মুছে ফেলা একটি লোকেশন");

  const set = lines.find((l) => l.location_ids.length > 1);
  if (set) {
    return {
      refusal: {
        code: "split_set",
        message:
          `The stock of "${set.title}" is reserved at ${set.location_ids.map(en).join(" and ")}. ` +
          "In Inventory, move the parts and their reservation to one location, then pack. " +
          "If you don't have permission for this, ask the Owner. / " +
          `"${set.title}"-এর স্টক সংরক্ষিত আছে এখানে: ${set.location_ids.map(bn).join(" ও ")}। ইনভেন্টরিতে ` +
          "অংশগুলো ও সেগুলোর রিজার্ভেশন এক লোকেশনে আনুন, তারপর প্যাক করুন। " +
          "এই কাজের অনুমতি না থাকলে মালিককে বলুন।",
      },
    };
  }
  if (places.length > 1) {
    const list = (name: (id: string) => string) =>
      lines.map((l) => `${l.title}: ${name(l.location_ids[0]!)}`).join("; ");
    return {
      refusal: {
        code: "split_locations",
        message:
          `These products are reserved at different locations (${list(en)}). ` +
          "Pack each location on its own. / " +
          `এই পণ্যগুলো আলাদা লোকেশনে সংরক্ষিত (${list(bn)})। প্রতিটি লোকেশন আলাদা করে প্যাক করুন।`,
      },
    };
  }
  // Medusa cannot pack at a deleted location. The order page has the steps one by one (admin/lib/packing.ts).
  if (plan.locations.some((l) => l.id === places[0] && l.name === null)) {
    return {
      refusal: {
        code: "deleted_location",
        message:
          "This stock is reserved at a deleted location. In Inventory, open the item. If the location you use now is not in the “Locations” list, add it with “Manage locations”. Choose “Edit” in its menu and raise “In stock”. Then, in the “Reservations” list on the same page, choose “Edit” in the menu of this order's reservation and change “Location”. Then pack the order. " +
          `If you don't have permission for this, ask the Owner. Order ID: ${orderId} / ` +
          "এই স্টক মুছে ফেলা একটি লোকেশনে সংরক্ষিত। ইনভেন্টরিতে আইটেমটি খুলুন। এখন যে লোকেশন ব্যবহার করেন, তা “Locations” তালিকায় না থাকলে “Manage locations” দিয়ে যোগ করুন। সেটির মেনু থেকে “Edit” বেছে নিয়ে “In stock” বাড়ান। তারপর একই পেজের “Reservations” তালিকায় এই অর্ডারের রিজার্ভেশনের মেনু থেকে “Edit” বেছে নিয়ে “Location” বদলান। এরপর অর্ডারটি প্যাক করুন। " +
          `এই কাজের অনুমতি না থাকলে মালিককে বলুন। Order ID: ${orderId}`,
      },
    };
  }
  if (asked && asked !== places[0]) {
    return {
      refusal: {
        code: "reserved_elsewhere",
        message:
          `The stock of this order is reserved at ${en(places[0]!)}. Pack it from there. / ` +
          `এই অর্ডারের স্টক সংরক্ষিত আছে এখানে: ${bn(places[0]!)}। সেখান থেকে প্যাক করুন।`,
      },
    };
  }
  return { location_id: places[0]! };
}

/** A line that is short (`unitsShort`). Not even a part of it: Medusa refuses that, in its own words. */
function refuseShort(plan: PackingPlan, itemIds: string[]) {
  const line = plan.lines.find((l) => l.short > 0 && itemIds.includes(l.id));
  if (!line) return undefined;
  const refusal: Refusal = {
    code: "short",
    message:
      `Not enough in stock: "${line.title}" is ${line.short} short. Add stock first, lower the quantity on the order, or cancel the order. / ` +
      `যথেষ্ট স্টক নেই: "${line.title}" ${line.short}টি কম আছে। আগে স্টক যোগ করুন, অথবা অর্ডারে পরিমাণ কমান, অথবা অর্ডারটি বাতিল করুন।`,
  };
  return { refusal };
}

type Body = { location_id?: unknown; items?: unknown } | undefined;

/** No button of ours sends it, and only one of the two would be checked. */
const LINE_TWICE =
  "Not packed: the same order line is listed twice. Reload the page and try again. / " +
  "প্যাক হয়নি: অর্ডারের একই লাইন দুবার এসেছে। পেজটি আবার লোড করে চেষ্টা করুন।";
/** Too few pieces for this order at all: staff cannot allow anything. */
const TOO_FEW: Refusal = {
  code: "takes_reserved",
  message:
    "Not packed: this order would take pieces that are reserved for another order. Get the " +
    "missing products first. / " +
    "প্যাক হয়নি: এই অর্ডার প্যাক করলে অন্য অর্ডারের জন্য রাখা পণ্য লেগে যাবে। আগে কম থাকা পণ্য সংগ্রহ করুন।",
};
const TAKES_RESERVED: Refusal = {
  code: "takes_reserved",
  message:
    "Not packed: this order would take pieces that are reserved for another order. Get the " +
    "missing products first. Can the other order wait for new stock? Then choose " +
    '"Use reserved pieces" under Order handling and pack again. If you don\'t see that button, ' +
    "ask the Owner or Manager. / " +
    "প্যাক হয়নি: এই অর্ডার প্যাক করলে অন্য অর্ডারের জন্য রাখা পণ্য লেগে যাবে। আগে কম থাকা পণ্য সংগ্রহ করুন। " +
    "অন্য অর্ডারটি কি নতুন স্টকের জন্য অপেক্ষা করতে পারবে? তাহলে অর্ডার হ্যান্ডলিং-এ “রিজার্ভ করা পণ্য ব্যবহার করুন” " +
    "চেপে আবার প্যাক করুন। বাটনটি না দেখলে মালিক বা ম্যানেজারকে বলুন।",
};

/**
 * Would packing these units take pieces that other orders have reserved (issue 2169)? Asked only
 * of a paid order that was placed with too little stock. "may_allow": there are enough pieces, and
 * staff have not allowed it for this order. "too_few": not even with the reserved ones.
 */
export async function takesReserved(
  container: MedusaContainer,
  orderId: string,
  /**
   * Every line of the order that is still open: none of their reservations is another order's.
   * `packed`: units packed now, 0 for a line that stays; without it everything still open.
   */
  lines: { id: string; quantity: number; packed?: number }[],
): Promise<false | "may_allow" | "too_few"> {
  const { metadata } = await container
    .resolve(Modules.ORDER)
    .retrieveOrder(orderId, { select: ["id", "metadata"] });
  if (!lines.length || !stockShortOf(metadata).length) return false;
  const inventory = container.resolve(Modules.INVENTORY);
  const own = await inventory.listReservationItems(
    { line_item_id: lines.map((l) => l.id) },
    { take: null },
  );
  if (!own.length) return false;
  const at = (r: { inventory_item_id: string; location_id: string }) =>
    `${r.inventory_item_id} ${r.location_id}`;
  const held = new Map<string, number>();
  const taken = new Map<string, number>();
  for (const r of own) {
    const { quantity, packed = quantity } = lines.find((l) => l.id === r.line_item_id)!;
    const n = Number(r.quantity);
    held.set(at(r), (held.get(at(r)) ?? 0) + n);
    // A set reserves its parts: they go in the same share as the set.
    taken.set(at(r), (taken.get(at(r)) ?? 0) + (n * packed) / quantity);
  }
  const levels = await inventory.listInventoryLevels(
    { inventory_item_id: own.map((r) => r.inventory_item_id) },
    { take: null },
  );
  const conflicts = levels.flatMap((l) => {
    // Only what is packed now: a missing product does not hold up one that is there.
    if (!taken.get(at(l))) return [];
    const others = Number(l.reserved_quantity) - held.get(at(l))!;
    const left = Number(l.stocked_quantity) - taken.get(at(l))!;
    return others > 0 && left < others ? [left] : [];
  });
  if (!conflicts.length) return false;
  if (conflicts.some((left) => left < 0)) return "too_few";
  return metadata?.[USE_RESERVED] ? false : "may_allow";
}

/**
 * The order lines whose reserved pieces are not all there (issue 2169): another order was packed
 * with them, or a count found fewer. First come, first served, so the newest reservations wait.
 */
export async function linesWithoutStock(container: MedusaContainer): Promise<Set<string>> {
  const { rows } = await container.resolve(ContainerRegistrationKeys.PG_CONNECTION).raw(
    `select distinct line_item_id from (
       select r.line_item_id, l.stocked_quantity,
              sum(r.quantity) over (partition by l.id order by r.created_at, r.id) as wanted
       from inventory_level l
       join reservation_item r on r.inventory_item_id = l.inventory_item_id
        and r.location_id = l.location_id and r.deleted_at is null
       where l.deleted_at is null and l.stocked_quantity < l.reserved_quantity
     ) x where wanted > stocked_quantity and line_item_id is not null`,
  );
  return new Set((rows as { line_item_id: string }[]).map((r) => r.line_item_id));
}

/**
 * POST /admin/orders/:id/fulfillments, after `holdOrderLock`: every way of packing (Medusa's form,
 * the order queue, the order page). Fills in the location that holds the reservations, so that a
 * later cancel puts the stock back there; 409 and nothing written when another location is asked
 * for, the products are at different locations, or a paid order that was short would take pieces
 * other orders have reserved.
 */
export async function packFromReservedLocation(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  try {
    const body = req.body as Body;
    const items = Array.isArray(body?.items)
      ? (body.items as ({ id?: unknown; quantity?: unknown } | null)[])
      : [];
    const ids = items.map((i) => i?.id).filter((id): id is string => typeof id === "string");
    if (new Set(ids).size < ids.length) {
      res.status(400).json({ type: "invalid_data", message: LINE_TWICE });
      return;
    }
    const plan = ids.length ? await packingPlan(req.scope, req.params.id!) : null;
    const asked = typeof body?.location_id === "string" ? body.location_id : undefined;
    const found = plan
      ? (refuseShort(plan, ids) ?? packingLocation(plan, ids, asked, req.params.id!))
      : undefined;
    if (found && "refusal" in found) {
      res.status(409).json({ type: "not_allowed", ...found.refusal });
      return;
    }
    const lines = plan?.lines ?? [];
    const packing = lines.map((l) => {
      const item = items.find((i) => i?.id === l.id);
      return { ...l, packed: item ? Number(item.quantity) : 0 };
    });
    if (found && (await takesReserved(req.scope, req.params.id!, packing))) {
      // The button is for the whole order: named only when it is there.
      const whole = await takesReserved(req.scope, req.params.id!, lines);
      const refusal = whole === "may_allow" ? TAKES_RESERVED : TOO_FEW;
      res.status(409).json({ type: "not_allowed", ...refusal });
      return;
    }
    if (found) {
      // Before or after Medusa's own body validation: whichever body the handler reads.
      for (const b of [req.body, (req as { validatedBody?: unknown }).validatedBody] as Body[]) {
        if (b) b.location_id = found.location_id;
      }
    }
    next();
  } catch (err) {
    next(err);
  }
}
