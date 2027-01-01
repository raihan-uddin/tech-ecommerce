import { ButtonLink } from "@technova/ui";
import { NEW_PRODUCT } from "../../lib/messages.ts";
import { canCreateProducts } from "../../lib/new-product.ts";

/** A04's "Add product" (issue 2318): drawn only for a role that may create products. */
export function AddProductLink({ permissions }: { permissions: readonly string[] }) {
  if (!canCreateProducts(permissions)) return null;
  return <ButtonLink href="/catalogue/products/new">{NEW_PRODUCT.add}</ButtonLink>;
}
