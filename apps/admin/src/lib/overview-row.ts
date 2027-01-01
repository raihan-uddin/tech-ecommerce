import { adminFetch } from "./admin-fetch.ts";
import { OVERVIEW_Q_MAX } from "./product.ts";
import type { OverviewRow } from "./products-list.ts";

/** The product's row of the products overview (the server's own flags), found by its address. */
export async function readOverviewRow(
  id: string,
  handle: string,
): Promise<OverviewRow | undefined> {
  const q = encodeURIComponent(handle.slice(0, OVERVIEW_Q_MAX));
  const answer = await adminFetch<{ products: OverviewRow[] }>(
    `/admin/products-overview?q=${q}&limit=100`,
  );
  return answer.products.find((p) => p.id === id);
}
