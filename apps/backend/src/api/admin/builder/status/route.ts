import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { loadClient } from "../../../../lib/client";

/**
 * GET /admin/builder/status (`settings.view`, issue 566): whether the customer-facing Package
 * Builder is switched on for this shop (`features.packageBuilder` in client.json). The Builder
 * rules screen always works, so staff can set it up before the switch goes on; this only lets
 * it say so. → `{ customer_builder: boolean }`.
 */
export async function GET(_req: MedusaRequest, res: MedusaResponse) {
  const client = (await loadClient()) as unknown as { features?: { packageBuilder?: boolean } };
  res.json({ customer_builder: client.features?.packageBuilder === true });
}
