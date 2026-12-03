import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import {
  CURRENCY,
  DELIVERY_DHAKA,
  DELIVERY_OUTSIDE,
  STORE_PICKUP,
} from "../../../../lib/seed-store";

type Option = {
  type?: { code?: string } | null;
  prices?: { amount: number; currency_code: string; price_rules?: unknown[] }[];
};

/**
 * GET /store/settings/storefront → {storefront: {delivery: {inside_dhaka, outside_dhaka, pickup}}}
 * so the product page can show delivery charges before a cart exists. Read live from the seeded
 * shipping options (by type code), so a fee changed in the admin shows here too; null when an
 * option is missing. Storefront cache tag: `settings`.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "shipping_option",
    fields: ["type.code", "prices.amount", "prices.currency_code"],
    filters: {},
  });
  const amount = (code: string) => {
    const option = (data as Option[]).find((o) => o.type?.code === code);
    const price = option?.prices?.find((p) => p.currency_code === CURRENCY);
    return price ? Number(price.amount) : null;
  };
  res.json({
    storefront: {
      delivery: {
        inside_dhaka: amount(DELIVERY_DHAKA),
        outside_dhaka: amount(DELIVERY_OUTSIDE),
        pickup: amount(STORE_PICKUP),
      },
    },
  });
}
