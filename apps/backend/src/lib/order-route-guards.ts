import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";

/** Core store order routes the storefront does not use: closed, answered as not found. */
export function refuseUnusedOrderRoute(_req: MedusaRequest, res: MedusaResponse) {
  res.status(404).json({ type: "not_found", message: "Not found" });
}
