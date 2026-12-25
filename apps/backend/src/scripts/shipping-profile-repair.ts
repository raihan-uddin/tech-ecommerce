import type { ExecArgs } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import {
  PICKUP_PROFILE_NOTE,
  pickupWithOtherProfile,
  productsWithoutShippingProfile,
  productsWithOtherProfile,
  shippingProfileLinks,
  shopShippingProfileId,
} from "../lib/shop-shipping-profile";

/**
 * `medusa exec ./src/scripts/shipping-profile-repair.ts [apply]` (issue 1866)
 *
 * Gives every product without a shipping profile the one the shop's delivery options use:
 * without it, an order with that product is refused. A dry run unless `apply` is given: it lists
 * the handles and writes nothing. Adds only the missing link: a profile that is set stays,
 * orders are not touched, and a second run finds nothing. A product with
 * another profile cannot be ordered either (issue 1876): it is listed, staff choose the right one.
 * So is a pickup option with another profile than the delivery options.
 * Steps: the runbook
 * docs/runbooks/products-without-shipping-profile.md.
 */
export default async function shippingProfileRepair({ container, args }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const apply = args.includes("apply");
  const tag = apply ? "" : "[dry run] ";
  const { data } = await container
    .resolve(ContainerRegistrationKeys.QUERY)
    .graph({ entity: "product", fields: ["id", "handle", "status"] });
  const products = data as { id: string; handle: string; status: string }[];
  // Options that this script does not change either: staff do, in Settings.
  for (const name of await pickupWithOtherProfile(container))
    logger.warn(PICKUP_PROFILE_NOTE(name));
  const profileId = await shopShippingProfileId(container);
  if (!profileId) throw new Error("The shop has no delivery option yet: run the store seed first");

  const byId = new Map(products.map((p) => [p.id, p]));
  const wrong = await productsWithOtherProfile(container, [...byId.keys()], profileId);
  for (const { id, profile } of wrong) {
    const p = byId.get(id)!;
    logger.info(`${p.handle} (${p.status}): has the shipping profile "${profile}"`);
  }
  if (wrong.length) {
    logger.info(
      `Orders with the ${wrong.length} product(s) above are refused: checkout needs another shipping profile. ` +
        "Not changed here: choose the right one on the product's page, or take it away there.",
    );
  }

  const missing = await productsWithoutShippingProfile(
    container,
    products.map((p) => p.id),
  );
  if (apply && missing.length) {
    await container
      .resolve(ContainerRegistrationKeys.LINK)
      .create(shippingProfileLinks(missing, profileId));
  }
  const ids = new Set(missing);
  for (const p of products) if (ids.has(p.id)) logger.info(`${tag}${p.handle} (${p.status})`);
  logger.info(
    `${tag}${missing.length} of ${products.length} products had no shipping profile` +
      (apply ? "; they have the shop's one now." : ". Nothing written: run again with apply."),
  );
}
