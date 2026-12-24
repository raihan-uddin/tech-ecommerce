import type { ExecArgs } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import {
  productsWithoutShippingProfile,
  productsWithUnusedProfile,
  shippingProfileLinks,
  shopShippingProfileId,
} from "../lib/shop-shipping-profile";

/**
 * `medusa exec ./src/scripts/shipping-profile-repair.ts [apply]` (issue 1866)
 *
 * Gives every product without a shipping profile the one the shop's delivery options use:
 * without it, an order with that product is refused. A dry run unless `apply` is given: it lists
 * the handles and writes nothing. Adds only the missing link: a profile that is set stays,
 * orders are not touched, and a second run finds nothing. A product with a profile that no delivery
 * option uses cannot be ordered either (issue 1876): it is listed, staff choose another one.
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
  const byId = new Map(products.map((p) => [p.id, p]));
  const unused = await productsWithUnusedProfile(container, [...byId.keys()]);
  // Before anything below can stop the script.
  for (const { id, profile } of unused) {
    const p = byId.get(id)!;
    logger.info(
      `${p.handle} (${p.status}): no delivery option uses its shipping profile "${profile}"`,
    );
  }
  if (unused.length) {
    logger.info(
      `${unused.length} product${unused.length > 1 ? "s have" : " has"} a shipping profile that no delivery option uses. ` +
        "Not changed here: choose another one on the product's page.",
    );
  }

  const profileId = await shopShippingProfileId(container);
  if (!profileId) throw new Error("The shop has no delivery option yet: run the store seed first");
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
