import type { Text } from "./i18n";
import { hasAll, type MyPermissions } from "./permissions";

/** The same look as the new admin's links to this one: ↗ and a note for screen readers (#2399). */
export const NEW_ADMIN = {
  open: { en: "Open in the new admin", bn: "নতুন অ্যাডমিনে খুলুন" },
  note: {
    en: " (opens the new admin in a new tab)",
    bn: " (নতুন ট্যাবে নতুন অ্যাডমিন খুলবে)",
  },
  here: { en: "Open here", bn: "এখানে খুলুন" },
} satisfies Record<string, Text>;

/**
 * The product's page in the new admin, or its product list without an id. Null when there is
 * nothing to open: the new admin is off, this person cannot sign in there, or their role cannot
 * open its Catalogue (`catalogue.view`, as its own pages ask).
 */
export function newCatalogueHref(me: MyPermissions | undefined, productId?: string): string | null {
  if (!me?.new_admin || !hasAll(me, "catalogue.view")) return null;
  const page = productId ? `/catalogue/products/${encodeURIComponent(productId)}` : "/catalogue";
  return me.new_admin.url + page;
}

/** Whether a product's name opens the new admin first (`admin.catalogue.modern`). */
export const prefersNewCatalogue = (me: MyPermissions | undefined): boolean =>
  !!me?.new_admin?.catalogue_modern && newCatalogueHref(me) !== null;
