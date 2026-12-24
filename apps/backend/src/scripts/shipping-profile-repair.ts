import type { ExecArgs } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import {
  productsWithoutShippingProfile,
  shippingProfileLinks,
  shopShippingProfileId,
} from "../lib/shop-shipping-profile";

/**
 * `medusa exec ./src/scripts/shipping-profile-repair.ts [apply]` (issue 1866)
 *
 * Gives every product without a shipping profile the one the shop's delivery options use:
 * without it, an order with that product is refused. A dry run unless `apply` is given: it lists
 * the handles and writes nothing. Adds only the missing link: a profile that is set stays,
 * orders are not touched, and a second run finds nothing. Steps: the runbook
 * docs/runbooks/products-without-shipping-profile.md.
 */
export default async function shippingProfileRepair({ container, args }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const apply = args.includes("apply");
  const tag = apply ? "" : "[dry run] ";
  const profileId = await shopShippingProfileId(container);
  if (!profileId) throw new Error("The shop has no delivery option yet: run the store seed first");

  const { data } = await container
    .resolve(ContainerRegistrationKeys.QUERY)
    .graph({ entity: "product", fields: ["id", "handle", "status"] });
  const products = data as { id: string; handle: string; status: string }[];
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
