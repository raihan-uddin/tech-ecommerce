import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { FilterableShippingOptionProps, MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import { DELIVERY_DHAKA, DELIVERY_OUTSIDE } from "./seed-store";

const CHUNK = 200;

const refuse = (message: string) => new MedusaError(MedusaError.Types.INVALID_DATA, message);

type Rule = { id?: string; attribute?: string; value?: unknown };
type Option = {
  id: string;
  profile: string;
  typeId?: string;
  code?: string;
  /** In a set for store pickup: checkout offers all of these, by their set and not their code. */
  pickup: boolean;
  rules: Rule[];
};

async function allOptions(container: MedusaContainer): Promise<Option[]> {
  const options = await container
    .resolve(Modules.FULFILLMENT)
    .listShippingOptions(
      {},
      { relations: ["rules", "type", "service_zone.fulfillment_set"], take: null },
    );
  return options.map((o) => ({
    id: o.id,
    profile: o.shipping_profile_id,
    typeId: o.type?.id,
    code: o.type?.code,
    pickup: o.service_zone?.fulfillment_set?.type === "pickup",
    rules: o.rules ?? [],
  }));
}

/**
 * Which profile our checkout asks of a product (issue 1876). Checkout sends one method per cart: the
 * delivery option inside or outside Dhaka, or a pickup option. Medusa refuses an order when the
 * profile of a product is not the one of that method. The delivery options decide; without any
 * (pickup only) the pickup options do. Options that checkout does not offer count for nothing:
 * another code, switched off in the store, or for returns.
 */
function checkoutProfiles(options: Option[]) {
  const offered = options.filter(
    (o) =>
      (o.pickup || o.code === DELIVERY_DHAKA || o.code === DELIVERY_OUTSIDE) &&
      !o.rules.some(
        (r) =>
          (r.attribute === "enabled_in_store" && String(r.value) === "false") ||
          (r.attribute === "is_return" && String(r.value) === "true"),
      ),
  );
  const delivery = offered.filter((o) => !o.pickup);
  const needed = [...new Set((delivery.length ? delivery : offered).map((o) => o.profile))];
  const profile = needed.length === 1 ? needed[0]! : null;
  return {
    /** More than one: the options that decide differ, so no product fits all of them. */
    needed,
    /** The one profile a product needs, if there is one. */
    profile,
    /** Pickup options with another profile: they refuse the shop's products. */
    wrongPickup: offered.filter((o) => o.pickup && profile && o.profile !== profile),
  };
}

async function profileName(container: MedusaContainer, id: string) {
  const [profile] = await container
    .resolve(Modules.FULFILLMENT)
    .listShippingProfiles({ id: [id] }, { select: ["id", "name"] });
  return profile?.name ?? id;
}

/** Product ↔ shipping profile links, a few products at a time. */
async function profileLinks(container: MedusaContainer, productIds: string[]) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const links: { product_id: string; shipping_profile_id: string }[] = [];
  for (let i = 0; i < productIds.length; i += CHUNK) {
    const { data } = await query.graph({
      entity: "product_shipping_profile",
      fields: ["product_id", "shipping_profile_id"],
      filters: { product_id: productIds.slice(i, i + CHUNK) },
    });
    links.push(...(data as typeof links));
  }
  return links;
}

/**
 * The shipping profile every product needs, see `checkoutProfiles`. Null while checkout has no
 * option (store seed not run yet). Delivery options with different profiles: this throws.
 */
export async function shopShippingProfileId(container: MedusaContainer): Promise<string | null> {
  const { needed, profile } = checkoutProfiles(await allOptions(container));
  if (needed.length > 1) {
    throw refuse(
      `This was not saved: the shop's delivery options have different shipping profiles, so some orders would be refused. In Settings → Locations & Shipping, open the location, choose “Edit option” in the menu of each delivery option and give them all the “Shipping profile” that your products have. Then try again. / ` +
        `এটি সেভ হয়নি: দোকানের ডেলিভারির Shipping option-গুলোতে আলাদা আলাদা Shipping profile আছে, তাই কিছু অর্ডার নেওয়া যাবে না। Settings → Locations & Shipping-এ লোকেশনটি খুলুন, ডেলিভারির প্রতিটি Shipping option-এর মেনু থেকে “Edit option” বেছে নিন এবং আপনাদের পণ্যে যে “Shipping profile” আছে, সবগুলোতে সেটিই দিন। তারপর আবার চেষ্টা করুন।`,
    );
  }
  return profile;
}

/** Names of the pickup options that refuse the shop's products (`wrongPickup`). */
export async function pickupWithOtherProfile(container: MedusaContainer): Promise<string[]> {
  const { wrongPickup } = checkoutProfiles(await allOptions(container));
  if (!wrongPickup.length) return [];
  const options = await container
    .resolve(Modules.FULFILLMENT)
    .listShippingOptions({ id: wrongPickup.map((o) => o.id) }, { select: ["id", "name"] });
  return options.map((o) => o.name);
}

/** Logged once at start: nothing is changed by itself. */
export async function notePickupProfiles(container: MedusaContainer) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    for (const name of await pickupWithOtherProfile(container)) {
      logger.warn(PICKUP_PROFILE_NOTE(name));
    }
  } catch (err) {
    logger.warn(`Shipping profiles of the pickup options not checked: ${(err as Error).message}`);
  }
}
export const PICKUP_PROFILE_NOTE = (name: string) =>
  `Pickup option "${name}" has another shipping profile than the delivery options: orders with it are refused. Give it the same one in Settings, Locations & Shipping.`;

export async function productsWithoutShippingProfile(
  container: MedusaContainer,
  productIds: string[],
): Promise<string[]> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const missing: string[] = [];
  for (let i = 0; i < productIds.length; i += CHUNK) {
    const { data } = await query.graph({
      entity: "product",
      fields: ["id", "shipping_profile.id"],
      filters: { id: productIds.slice(i, i + CHUNK) },
    });
    for (const p of data as { id: string; shipping_profile?: { id: string } | null }[]) {
      if (!p.shipping_profile?.id) missing.push(p.id);
    }
  }
  return missing;
}

export const shippingProfileLinks = (productIds: string[], shipping_profile_id: string) =>
  productIds.map((product_id) => ({
    [Modules.PRODUCT]: { product_id },
    [Modules.FULFILLMENT]: { shipping_profile_id },
  }));

/** Products with another shipping profile than checkout needs: they cannot be ordered. */
export async function productsWithOtherProfile(
  container: MedusaContainer,
  productIds: string[],
  profileId: string,
) {
  const profiles = await container
    .resolve(Modules.FULFILLMENT)
    .listShippingProfiles({}, { select: ["id", "name"], take: null });
  const names = new Map(profiles.map((p) => [p.id, p.name]));
  return (await profileLinks(container, productIds)).flatMap((l) =>
    l.shipping_profile_id === profileId
      ? []
      : [{ id: l.product_id, profile: names.get(l.shipping_profile_id) ?? l.shipping_profile_id }],
  );
}

/**
 * For products that are new or whose shipping profile was just changed (issues 1866 and 1876):
 * the links to add, the shop's profile for each product without one. Medusa refuses an order with
 * a product that has none or another one, and everything else in that cart: another one is refused
 * here. Writes nothing, so the caller creates the links when all its other checks and writes are
 * done, and dismisses them in its undo. `named`: several products in one go, the message says which.
 */
export async function shippingProfilesToAdd(
  container: MedusaContainer,
  products: { id: string; title?: string | null }[],
  named: boolean,
) {
  if (!products.length) return [];
  const shopId = await shopShippingProfileId(container);
  if (!shopId) return [];
  const links = await profileLinks(
    container,
    products.map((p) => p.id),
  );
  const wrong = links.find((l) => l.shipping_profile_id !== shopId);
  if (wrong) {
    const [shop, other] = await Promise.all([
      profileName(container, shopId),
      profileName(container, wrong.shipping_profile_id),
    ]);
    const title = named && products.find((p) => p.id === wrong.product_id)?.title;
    const product = title ? `"${title}"` : "this product";
    const productBn = title ? `"${title}" পণ্যটির` : "এই পণ্যের";
    throw refuse(
      `Choose "${shop}" as the “Shipping profile” of ${product}. With "${other}", our checkout cannot take orders for it. / ` +
        `${productBn} “Shipping profile” হিসেবে "${shop}" বেছে নিন। "${other}" দিলে আমাদের চেকআউট পণ্যটির অর্ডার নিতে পারবে না।`,
    );
  }
  const linked = new Set(links.map((l) => l.product_id));
  return shippingProfileLinks(
    products.map((p) => p.id).filter((id) => !linked.has(id)),
    shopId,
  );
}

type OptionBody = {
  shipping_profile_id?: unknown;
  service_zone_id?: unknown;
  type?: { code?: string };
  type_id?: unknown;
  rules?: Rule[];
};
type RulesBatch = { create?: Rule[]; update?: Rule[]; delete?: string[] };

/** What the request writes to: one option, its rules, or all options of a type, zone, set or location. */
type Target = "new" | "option" | "rules" | "type" | "zone" | "set" | "location";

/** The options as they would be after the request. */
async function optionsAfter(req: MedusaRequest, target: Target, now: Option[]): Promise<Option[]> {
  const { id, zone_id } = req.params as { id: string; zone_id: string };
  const fulfillment = req.scope.resolve(Modules.FULFILLMENT);

  if (target === "rules") {
    const { create = [], update = [], delete: gone = [] } = (req.body ?? {}) as RulesBatch;
    const rulesOf = (rules: Rule[]) => [
      ...rules
        .filter((r) => !gone.includes(r.id!))
        .map((r) => ({ ...r, ...update.find((u) => u.id === r.id) })),
      ...create,
    ];
    return now.map((o) => (o.id === id ? { ...o, rules: rulesOf(o.rules) } : o));
  }

  // Checkout finds the delivery options by the code of their type.
  if (target === "type") {
    const { code } = (req.body ?? {}) as { code?: string };
    const after = (o: Option) => (req.method === "DELETE" ? undefined : (code ?? o.code));
    return now.map((o) => (o.typeId === id ? { ...o, code: after(o) } : o));
  }

  if (req.method === "POST") {
    const body = (req.body ?? {}) as OptionBody;
    let code = body.type?.code;
    if (typeof body.type_id === "string") {
      code = (await fulfillment.listShippingOptionTypes({ id: [body.type_id] }))[0]?.code;
    }
    const sent = {
      ...(typeof body.shipping_profile_id === "string" && { profile: body.shipping_profile_id }),
      ...(code && { code }),
      // Medusa replaces the whole list.
      ...(Array.isArray(body.rules) && { rules: body.rules }),
    };
    if (target === "option") return now.map((o) => (o.id === id ? { ...o, ...sent } : o));
    const [zone] = await fulfillment.listServiceZones(
      { id: [String(body.service_zone_id)] },
      { relations: ["fulfillment_set"] },
    );
    const pickup = zone?.fulfillment_set?.type === "pickup";
    return sent.profile
      ? [...now, { id: "", rules: [], pickup, ...sent, profile: sent.profile }]
      : now;
  }

  // Deleting: Medusa deletes the options of a zone, a set or a location with it.
  let filter: FilterableShippingOptionProps = { id };
  if (target === "zone") filter = { service_zone: { id: zone_id } };
  if (target === "set") filter = { service_zone: { fulfillment_set: { id } } };
  if (target === "location") {
    const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "location_fulfillment_set",
      fields: ["fulfillment_set_id"],
      filters: { stock_location_id: id },
    });
    const sets = (data as { fulfillment_set_id: string }[]).map((l) => l.fulfillment_set_id);
    if (!sets.length) return now;
    filter = { service_zone: { fulfillment_set: { id: sets } } };
  }
  const gone = await fulfillment.listShippingOptions(filter, { select: ["id"], take: null });
  return now.filter((o) => !gone.some((g) => g.id === o.id));
}

/**
 * Admin middleware for every route that writes shipping options: refused when checkout could then
 * not take orders for the products that have the shop's profile, by delivery or by a pickup option
 * that is fine today. While the delivery options differ nothing is refused: the way out is to
 * change them one by one, towards the profile that most products have.
 */
export const keepProductsDeliverable =
  (target: Target) =>
  async (req: MedusaRequest, _res: MedusaResponse, next: MedusaNextFunction) => {
    const now = await allOptions(req.scope);
    const before = checkoutProfiles(now);
    if (!before.profile) return next();
    const after = checkoutProfiles(await optionsAfter(req, target, now));
    const newlyWrong = after.wrongPickup.some(
      (o) => !before.wrongPickup.some((b) => b.id === o.id),
    );
    if (after.profile === before.profile && !newlyWrong) return next();

    const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "product_shipping_profile",
      fields: ["shipping_profile_id", "product.id"],
    });
    const counts = new Map<string, number>();
    for (const l of data as { shipping_profile_id: string; product?: { id: string } | null }[]) {
      if (l.product)
        counts.set(l.shipping_profile_id, (counts.get(l.shipping_profile_id) ?? 0) + 1);
    }
    const count = counts.get(before.profile) ?? 0;
    // Most products have another profile: the options went the wrong way, let staff turn back.
    if (!count || Math.max(...counts.values()) > count) return next();
    const shop = await profileName(req.scope, before.profile);
    throw refuse(
      `This change was not made: it would stop orders for the products with the shipping profile "${shop}" (${count}). Every shipping and pickup option that our checkout uses must have this “Shipping profile”, and at least one must have “Enable in store” on. / ` +
        `পরিবর্তনটি করা হয়নি: এতে "${shop}" নামের Shipping profile দেওয়া পণ্যগুলোর (${count}টি) অর্ডার বন্ধ হয়ে যেত। আমাদের চেকআউটের সব Shipping option ও Pickup option-এ এই “Shipping profile” থাকতে হবে, আর অন্তত একটিতে “Enable in store” চালু থাকতে হবে।`,
    );
  };
