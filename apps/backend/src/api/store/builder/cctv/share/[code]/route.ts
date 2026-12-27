import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { shareView } from "../../../../../../lib/builder/share";

/**
 * GET /store/builder/cctv/share/:code (issue 600): the shared package priced again now, with the
 * snapshot taken when it was shared, the price changes since and the parts that went out of stock
 * (with what the engine uses instead). A code that is not one (wrong shape, or unknown): 404, with
 * no database read for a wrong shape. CCTV packages only: `GET /store/builder/share/:code` opens
 * every builder's (issue 609). Never cached: prices and stock are today's.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const view = await shareView(req.scope, req.params.code ?? "", ["cctv"]);
  if (!view) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Shared package not found");
  // This route's readers expect a price; the newer route for every builder says `current: null`.
  if (!view.current) {
    throw new MedusaError(MedusaError.Types.UNEXPECTED_STATE, "The package could not be priced.");
  }
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ share: view });
}
