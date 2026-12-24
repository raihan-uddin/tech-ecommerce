import type { MedusaContainer } from "@medusajs/framework/types";
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { didNotArrive } from "./parcel-state";
import { paymentFeeOf } from "./settings/schemas";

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
};

type OrderRow = {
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
  };
}

type Refusal = {
  code: "reserved_elsewhere" | "split_locations" | "split_set" | "deleted_location" | "short";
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

/** Asked to pack units the shop does not have (`unitsShort`). */
function refuseShort(plan: PackingPlan, items: { id?: unknown; quantity?: unknown }[]) {
  const line = plan.lines.find(
    (l) =>
      l.short > 0 &&
      items.some((i) => i.id === l.id && Number(i.quantity ?? l.quantity) > l.quantity - l.short),
  );
  if (!line) return undefined;
  const refusal: Refusal = {
    code: "short",
    message:
      `Not enough in stock: "${line.title}" is ${line.short} short. Add stock first, or cancel the order. / ` +
      `স্টকে যথেষ্ট নেই: "${line.title}" ${line.short}টি কম আছে। আগে স্টক যোগ করুন, অথবা অর্ডারটি বাতিল করুন।`,
  };
  return { refusal };
}

type Body = { location_id?: unknown; items?: unknown } | undefined;

/**
 * POST /admin/orders/:id/fulfillments, after `holdOrderLock`: every way of packing (Medusa's form,
 * the order queue, the order page). Fills in the location that holds the reservations, so that a
 * later cancel puts the stock back there; 409 and nothing written when another location is asked
 * for or the products are at different locations.
 */
export async function packFromReservedLocation(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  try {
    const body = req.body as Body;
    const items = (Array.isArray(body?.items) ? body.items : []).filter(
      (i): i is { id?: unknown; quantity?: unknown } => !!i && typeof i === "object",
    );
    const ids = items.map((i) => i.id).filter((id): id is string => typeof id === "string");
    const plan = ids.length ? await packingPlan(req.scope, req.params.id!) : null;
    const asked = typeof body?.location_id === "string" ? body.location_id : undefined;
    const found = plan
      ? (refuseShort(plan, items) ?? packingLocation(plan, ids, asked, req.params.id!))
      : undefined;
    if (found && "refusal" in found) {
      res.status(409).json({ type: "not_allowed", ...found.refusal });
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
