import { adminFetch } from "./admin-fetch.ts";
import type { OverviewRow } from "./products-list.ts";

/** The product's row of the products overview (the server's own flags). */
export async function readOverviewRow(id: string): Promise<OverviewRow | undefined> {
  const answer = await adminFetch<{ products: OverviewRow[] }>(
    `/admin/products-overview?id=${encodeURIComponent(id)}&limit=1`,
  );
  return answer.products.find((p) => p.id === id);
}
