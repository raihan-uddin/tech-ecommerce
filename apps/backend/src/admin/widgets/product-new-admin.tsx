import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProduct, DetailWidgetProps } from "@medusajs/framework/types";
import { Container } from "@medusajs/ui";
import { NewAdminLink } from "../components/new-admin-link";
import { newCatalogueHref } from "../lib/new-admin";
import { usePermissions } from "../lib/permissions";

/** "Open in the new admin" on the product page (issue 384). Nothing while that one is off. */
const ProductNewAdminWidget = ({ data: product }: DetailWidgetProps<AdminProduct>) => {
  const href = newCatalogueHref(usePermissions().me, product.id);
  if (!href) return null;
  return (
    <Container className="px-6 py-3">
      <NewAdminLink href={href} className="txt-compact-small-plus" />
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "product.details.before" });

export default ProductNewAdminWidget;
