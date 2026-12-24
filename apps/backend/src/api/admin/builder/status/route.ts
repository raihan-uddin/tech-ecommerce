import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { builderEnabled, builderFlags, securityBuilderEnabled } from "../../../../lib/builder";
import { ATTRIBUTE_MODULE } from "../../../../modules/attribute";
import type AttributeModuleService from "../../../../modules/attribute/service";

/**
 * GET /admin/builder/status (`settings.view`, issue 566): whether the customer-facing builders are
 * switched on for this shop, as the shop itself reads it (the published theme's `package_builder`
 * and `security_builder`; the first falls back to client.json). The Builder rules screen always
 * works, so staff can set it up before; this only lets it say so. → `{ customer_builder: boolean,
 * installation_pricing: "bands" | "phone" (the client's preset), security_builder: boolean,
 * door_products: boolean (some product says which part of a door it is, issue 606) }`.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const attributes = req.scope.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
  const [customer_builder, security_builder, flags, doorValues] = await Promise.all([
    builderEnabled(req.scope),
    securityBuilderEnabled(req.scope),
    builderFlags(),
    attributes.listProductAttributeValues(
      { attribute: { key: "door_part" } },
      { select: ["id"], take: 1 },
    ),
  ]);
  res.json({
    customer_builder,
    // What a saved setting without an installation pricing falls back to (client.json `builder`).
    installation_pricing: flags.installationPricing,
    security_builder,
    door_products: doorValues.length > 0,
  });
}
