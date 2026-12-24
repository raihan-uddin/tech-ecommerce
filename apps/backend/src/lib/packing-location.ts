import type { MedusaContainer } from "@medusajs/framework/types";
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";

// Where an order is packed (issue 1779): at the stock location that holds its reservations.
// Medusa's own "Create fulfillment" form starts with the shipping option's location, takes the
// stock off whatever location it is given and removes the reservation at the other one. With one
// stock location the two are always the same.

export type PackingLine = {
  id: string;
  title: string;
  /** Units not packed yet. */
  quantity: number;
  /** Where its stock is reserved: one, more for a set with parts in two places, none untracked. */
  location_ids: string[];
};
export type PackingPlan = {
  lines: PackingLine[];
  locations: { id: string; name: string }[];
  /** The location Medusa's own form starts with. */
  form_location_id: string | null;
};

type OrderRow = {
  items?: ({
    id: string;
    title?: string | null;
    product_title?: string | null;
    quantity: unknown;
    detail?: { fulfilled_quantity?: unknown } | null;
  } | null)[];
  shipping_methods?: ({ shipping_option_id?: string | null } | null)[];
};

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
      "items.detail.fulfilled_quantity",
      "shipping_methods.shipping_option_id",
    ],
    filters: { id: orderId },
  });
  const order = data[0] as OrderRow | undefined;
  if (!order) return null;
  const open = (order.items ?? []).flatMap((i) => {
    const quantity = i ? Number(i.quantity) - Number(i.detail?.fulfilled_quantity ?? 0) : 0;
    return i && quantity > 0
      ? [{ id: i.id, title: i.product_title ?? i.title ?? "", quantity }]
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
  const lines = open.map((l) => ({
    ...l,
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
    locations: ids.map((id) => ({ id, name: locations.find((l) => l.id === id)?.name ?? id })),
    form_location_id: start?.service_zone?.fulfillment_set?.location?.id ?? null,
  };
}

type Refusal = { code: "reserved_elsewhere" | "split_locations" | "split_set"; message: string };

/**
 * The location to pack `itemIds` from, or why that cannot be done in one go. `undefined` when
 * nothing of them is reserved (untracked products): Medusa then decides as before.
 */
export function packingLocation(
  plan: PackingPlan,
  itemIds: string[],
  asked: string | undefined,
): { location_id: string } | { refusal: Refusal } | undefined {
  const lines = plan.lines.filter((l) => itemIds.includes(l.id) && l.location_ids.length);
  const places = [...new Set(lines.flatMap((l) => l.location_ids))];
  if (!places.length) return undefined;
  const name = (id: string) => plan.locations.find((l) => l.id === id)?.name ?? id;
  const names = (ids: string[], and: string) => ids.map(name).join(` ${and} `);

  const set = lines.find((l) => l.location_ids.length > 1);
  if (set) {
    return {
      refusal: {
        code: "split_set",
        message:
          `The stock of "${set.title}" is reserved at ${names(set.location_ids, "and")}. ` +
          "In Inventory, move the parts and their reservation to one location, then pack. / " +
          `"${set.title}"-এর স্টক ${names(set.location_ids, "ও")}-এ সংরক্ষিত। ইনভেন্টরিতে ` +
          "অংশগুলো ও সেগুলোর রিজার্ভেশন এক লোকেশনে আনুন, তারপর প্যাক করুন।",
      },
    };
  }
  if (places.length > 1) {
    const list = lines.map((l) => `${l.title}: ${name(l.location_ids[0]!)}`).join("; ");
    return {
      refusal: {
        code: "split_locations",
        message:
          `These products are reserved at different locations (${list}). ` +
          "Pack each location on its own. / " +
          `এই পণ্যগুলো আলাদা লোকেশনে সংরক্ষিত (${list})। প্রতিটি লোকেশন আলাদা করে প্যাক করুন।`,
      },
    };
  }
  if (asked && asked !== places[0]) {
    const at = name(places[0]!);
    return {
      refusal: {
        code: "reserved_elsewhere",
        message:
          `The stock of this order is reserved at ${at}. Pack it from ${at}. / ` +
          `এই অর্ডারের স্টক ${at}-এ সংরক্ষিত। ${at} থেকে প্যাক করুন।`,
      },
    };
  }
  return { location_id: places[0]! };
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
    const items = Array.isArray(body?.items) ? (body.items as ({ id?: unknown } | null)[]) : [];
    const ids = items.map((i) => i?.id).filter((id): id is string => typeof id === "string");
    const plan = ids.length ? await packingPlan(req.scope, req.params.id!) : null;
    const asked = typeof body?.location_id === "string" ? body.location_id : undefined;
    const found = plan ? packingLocation(plan, ids, asked) : undefined;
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
