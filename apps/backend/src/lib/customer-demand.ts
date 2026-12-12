import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, ProductStatus } from "@medusajs/framework/utils";

// The signed-in customer's own stock alerts and product requests (issue 925). Rows are matched on
// `customer_id` only: an account's email is not verified, so matching on it would show (and let
// someone cancel) another person's sign-ups. Contact details and staff notes never leave here.

export type DemandProduct = { title: string; handle: string; thumbnail: string | null };

type AlertRow = {
  id: string;
  variant_id: string;
  product_id: string;
  status: string;
  created_at: Date | string;
  notified_at: Date | string | null;
};

type RequestRow = {
  id: string;
  product_id: string | null;
  product_text: string | null;
  quantity: number;
  status: string;
  created_at: Date | string;
};

/** How many rows one account page shows, newest first. */
export const OWN_DEMAND_LIMIT = 50;

export function ownAlertView(row: AlertRow, products: Map<string, DemandProduct>) {
  const { id, variant_id, product_id, status, created_at, notified_at } = row;
  return {
    id,
    variant_id,
    product_id,
    status,
    created_at,
    notified_at,
    product: products.get(product_id) ?? null,
  };
}

export function ownPriceAlertView(
  row: AlertRow & { target_amount: number },
  products: Map<string, DemandProduct>,
) {
  return { ...ownAlertView(row, products), target_amount: row.target_amount };
}

export function ownRequestView(row: RequestRow, products: Map<string, DemandProduct>) {
  const { id, product_id, product_text, quantity, status, created_at } = row;
  return {
    id,
    product_id,
    product_text,
    quantity,
    status,
    created_at,
    product: (product_id && products.get(product_id)) || null,
  };
}

/** Name, handle and photo of the published products among `ids` (others are left out). */
export async function demandProducts(
  container: MedusaContainer,
  ids: (string | null)[],
): Promise<Map<string, DemandProduct>> {
  const unique = [...new Set(ids.filter((id): id is string => !!id))];
  if (!unique.length) return new Map();
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product",
    fields: ["id", "title", "handle", "thumbnail", "status"],
    filters: { id: unique },
  });
  type Row = DemandProduct & { id: string; status: string };
  return new Map(
    (data as unknown as Row[])
      .filter((p) => p.status === ProductStatus.PUBLISHED)
      .map(({ id, title, handle, thumbnail }) => [id, { title, handle, thumbnail }]),
  );
}
