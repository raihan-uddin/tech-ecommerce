import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { listStoreComparisons } from "../../../lib/comparisons";

/**
 * GET /store/comparisons (issue 194): the "X vs Y" pages the shop shows (published, both
 * products published), as `{path, product_a, product_b (handles), title_a, title_b, verdict: {en, bn},
 * author_name, author_url, updated_at}`. `path` is locale-free and canonical; the reverse
 * order redirects there (storefront).
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.json({ comparisons: await listStoreComparisons(req.scope) });
}
