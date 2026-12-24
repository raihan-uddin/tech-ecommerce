import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { FilterableShippingOptionProps, MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";

const CHUNK = 200;

const refuse = (message: string) => new MedusaError(MedusaError.Types.INVALID_DATA, message);

/** The shop's delivery and pickup options; an option for returns brings nothing to a customer. */
async function deliveryOptions(container: MedusaContainer) {
  const options = await container
    .resolve(Modules.FULFILLMENT)
    .listShippingOptions(
      {},
      { select: ["id", "shipping_profile_id"], relations: ["rules"], take: null },
    );
  return options.filter(
    (o) => !o.rules?.some((r) => r.attribute === "is_return" && String(r.value) === "true"),
  );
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
 * The shipping profile that the shop's delivery and pickup options use: only a product with that
 * profile can be ordered. Null while the shop has no such option (store seed not run yet).
 * Options with different profiles: nobody can tell which one a product needs, so this throws.
 */
export async function shopShippingProfileId(container: MedusaContainer): Promise<string | null> {
  const options = await deliveryOptions(container);
  const ids = [...new Set(options.map((o) => o.shipping_profile_id))];
  if (ids.length > 1) {
    throw refuse(
      "The shop's shipping options use more than one shipping profile: choose the shipping profile of the product. / " +
        "দোকানের Shipping option-গুলোতে একাধিক Shipping profile আছে। পণ্যটির Shipping profile বেছে নিন।",
    );
  }
  return ids[0] ?? null;
}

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

/** Products whose shipping profile is one that no delivery option uses: they cannot be ordered. */
export async function productsWithUnusedProfile(container: MedusaContainer, productIds: string[]) {
  const used = new Set((await deliveryOptions(container)).map((o) => o.shipping_profile_id));
  const profiles = await container
    .resolve(Modules.FULFILLMENT)
    .listShippingProfiles({}, { select: ["id", "name"], take: null });
  const unused = new Map(profiles.filter((p) => !used.has(p.id)).map((p) => [p.id, p.name]));
  return (await profileLinks(container, productIds)).flatMap((l) =>
    unused.has(l.shipping_profile_id)
      ? [{ id: l.product_id, profile: unused.get(l.shipping_profile_id)! }]
      : [],
  );
}

/**
 * For products that are new or whose shipping profile was just changed (issues 1866 and 1876):
 * the links to add, the shop's profile for each product without one. Medusa refuses an order with
 * a product that has none, or one that no delivery option uses, and everything else in that cart:
 * such a profile is refused here. Writes nothing, so the caller creates the links when all its
 * other checks and writes are done, and dismisses them in its undo.
 */
export async function shippingProfilesToAdd(container: MedusaContainer, productIds: string[]) {
  if (!productIds.length) return [];
  const used = new Set((await deliveryOptions(container)).map((o) => o.shipping_profile_id));
  // Store seed not run yet.
  if (!used.size) return [];
  const links = await profileLinks(container, productIds);
  const unused = links.find((l) => !used.has(l.shipping_profile_id));
  if (unused) {
    const name = await profileName(container, unused.shipping_profile_id);
    throw refuse(
      `No shipping option uses the shipping profile "${name}", so an order with this product would be refused. Choose another shipping profile for the product, or first add a shipping option with this profile in Settings → Locations & Shipping. / ` +
        `কোনো Shipping option-এ "${name}" নামের Shipping profile নেই, তাই এই পণ্য থাকলে অর্ডার নেওয়া যাবে না। পণ্যটির জন্য অন্য Shipping profile বেছে নিন, অথবা আগে Settings → Locations & Shipping-এ এই প্রোফাইল দিয়ে একটি Shipping option যোগ করুন।`,
    );
  }
  const linked = new Set(links.map((l) => l.product_id));
  const missing = productIds.filter((id) => !linked.has(id));
  const profileId = missing.length ? await shopShippingProfileId(container) : null;
  return profileId ? shippingProfileLinks(missing, profileId) : [];
}

type OptionHolder = "option" | "zone" | "set" | "location";

/** The delivery options a request deletes or changes: one, or all of a zone, a set or a location. */
async function optionsOf(
  req: MedusaRequest,
  holder: OptionHolder,
): Promise<FilterableShippingOptionProps | null> {
  const { id, zone_id } = req.params as { id: string; zone_id: string };
  if (holder === "option") return { id };
  if (holder === "zone") return { service_zone: { id: zone_id } };
  if (holder === "set") return { service_zone: { fulfillment_set: { id } } };
  const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "location_fulfillment_set",
    fields: ["fulfillment_set_id"],
    filters: { stock_location_id: id },
  });
  const sets = (data as { fulfillment_set_id: string }[]).map((l) => l.fulfillment_set_id);
  return sets.length ? { service_zone: { fulfillment_set: { id: sets } } } : null;
}

/**
 * Admin middleware for every route that deletes delivery options or gives one another shipping
 * profile: refused when products use a profile that no delivery option would have afterwards.
 */
export const keepProductsDeliverable =
  (holder: OptionHolder) =>
  async (req: MedusaRequest, _res: MedusaResponse, next: MedusaNextFunction) => {
    const newProfile = (req.body as { shipping_profile_id?: unknown } | undefined)
      ?.shipping_profile_id;
    if (req.method === "POST" && typeof newProfile !== "string") return next();
    const filter = await optionsOf(req, holder);
    if (!filter) return next();
    const touched = new Set(
      (
        await req.scope
          .resolve(Modules.FULFILLMENT)
          .listShippingOptions(filter, { select: ["id"], take: null })
      ).map((o) => o.id),
    );
    const options = await deliveryOptions(req.scope);
    const kept = new Set(
      options.filter((o) => !touched.has(o.id)).map((o) => o.shipping_profile_id),
    );
    if (req.method === "POST") kept.add(newProfile as string);
    const lost = options
      .filter((o) => touched.has(o.id) && !kept.has(o.shipping_profile_id))
      .map((o) => o.shipping_profile_id);
    if (!lost.length) return next();

    const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "product_shipping_profile",
      fields: ["shipping_profile_id", "product.id"],
      filters: { shipping_profile_id: lost },
    });
    const links = (
      data as { shipping_profile_id: string; product?: { id: string } | null }[]
    ).filter((l) => l.product);
    if (!links.length) return next();
    const id = links[0]!.shipping_profile_id;
    const name = await profileName(req.scope, id);
    const count = links.filter((l) => l.shipping_profile_id === id).length;
    throw refuse(
      `After this change no shipping option would use the shipping profile "${name}", and orders with products that have it (${count}) would be refused. First add another shipping option with this profile in Settings → Locations & Shipping, or give those products another shipping profile. / ` +
        `এই পরিবর্তনের পর কোনো Shipping option-এ "${name}" নামের Shipping profile থাকবে না, তাই এই প্রোফাইলের পণ্য (${count}টি) থাকলে অর্ডার নেওয়া যাবে না। আগে Settings → Locations & Shipping-এ এই প্রোফাইল দিয়ে আরেকটি Shipping option যোগ করুন, অথবা পণ্যগুলোতে অন্য Shipping profile দিন।`,
    );
  };
