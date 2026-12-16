import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { loadClient } from "../../../../lib/client";

/**
 * GET /admin/builder/status (`settings.view`, issue 566): whether the customer-facing Package
 * Builder is switched on for this shop (`features.packageBuilder` in client.json). The Builder
 * rules screen always works, so staff can set it up before the switch goes on; this only lets
 * it say so. → `{ customer_builder: boolean, installation_pricing: "bands" | "phone" }` (the client's preset).
 */
export async function GET(_req: MedusaRequest, res: MedusaResponse) {
  const client = (await loadClient()) as unknown as {
    features?: { packageBuilder?: boolean };
    builder?: { installationPricing?: string };
  };
  res.json({
    customer_builder: client.features?.packageBuilder === true,
    // What a saved setting without an installation pricing falls back to (client.json `builder`).
    installation_pricing: client.builder?.installationPricing === "phone" ? "phone" : "bands",
  });
}
