import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";

const CHUNK = 200;

/**
 * The shipping profile that the shop's delivery and pickup options use: only a product with that
 * profile can be ordered. Null while the shop has no such option (store seed not run yet).
 * Options with different profiles: nobody can tell which one a product needs, so this throws.
 */
export async function shopShippingProfileId(container: MedusaContainer): Promise<string | null> {
  const options = await container
    .resolve(Modules.FULFILLMENT)
    .listShippingOptions({}, { select: ["id", "shipping_profile_id"], take: null });
  const ids = [...new Set(options.map((o) => o.shipping_profile_id))];
  if (ids.length > 1) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "The shop's delivery options use more than one shipping profile: choose the shipping profile of the product.",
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

/**
 * Gives new products that came without a shipping profile the shop's one (issue 1866). Medusa
 * refuses an order with a stock-tracked product that has none, and everything else in that cart.
 * Returns the links it made, for the undo.
 */
export async function setMissingShippingProfiles(container: MedusaContainer, productIds: string[]) {
  const missing = await productsWithoutShippingProfile(container, productIds);
  const profileId = missing.length ? await shopShippingProfileId(container) : null;
  if (!profileId) return [];
  const links = shippingProfileLinks(missing, profileId);
  await container.resolve(ContainerRegistrationKeys.LINK).create(links);
  return links;
}
