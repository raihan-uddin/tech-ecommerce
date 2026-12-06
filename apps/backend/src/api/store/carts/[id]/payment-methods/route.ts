import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import {
  LAUNCH_PAYMENT_METHODS,
  shippingChoice,
  type Shipping,
} from "../../../../../lib/payment-rule";
import { offeredGateways } from "../../../../../lib/payments/gateway-config";

type CartRow = {
  region?: { payment_providers?: { id: string; is_enabled?: boolean }[] } | null;
  shipping_methods?: { shipping_option_id?: string | null }[];
};

/**
 * GET /store/carts/:id/payment-methods (#625): which payment methods the payment step shows.
 * Delivery → cash on delivery; store pickup → pay at showroom; then any online gateway that is
 * switched on (#494). The first method is the default. Only methods enabled on the cart's
 * region are listed. The same rule is enforced again when the cart completes
 * (workflows/hooks/payment-matches-shipping.ts), so this list is for display only.
 *
 * Response:
 * - `shipping`: the cart's current choice ("delivery" | "pickup"), or null before one is picked
 * - `payment_methods`: what to show now (empty until a shipping method is picked)
 * - `by_shipping`: the methods for each choice, so the page can update without another call
 *
 * Delivery fees are the shipping options' prices (core `GET /store/shipping-options?cart_id=`),
 * seeded from client.json and edited in admin.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY);
  const { data: carts } = await query.graph({
    entity: "cart",
    fields: [
      "region.payment_providers.id",
      "region.payment_providers.is_enabled",
      "shipping_methods.shipping_option_id",
    ],
    filters: { id: req.params.id },
  });
  const cart = carts[0] as CartRow | undefined;
  if (!cart) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Cart not found");

  const enabled = new Set(
    (cart.region?.payment_providers ?? []).filter((p) => p.is_enabled !== false).map((p) => p.id),
  );
  const optionIds = (cart.shipping_methods ?? [])
    .map((m) => m.shipping_option_id)
    .filter((id): id is string => !!id);
  const { data: options } = optionIds.length
    ? await query.graph({
        entity: "shipping_option",
        fields: ["service_zone.fulfillment_set.type"],
        filters: { id: optionIds },
      })
    : { data: [] };
  const shipping = shippingChoice(
    (options as { service_zone?: { fulfillment_set?: { type?: string } } }[]).map(
      (o) => o.service_zone?.fulfillment_set?.type ?? "unknown",
    ),
  );

  // Online gateways (#494) follow the launch method, for delivery and pickup alike, and only
  // while switched on in admin with every key saved: none are, until the client does that.
  const online = (await offeredGateways(cart.region?.payment_providers)).map(
    ({ provider_id, code }) => ({ provider_id, code }),
  );
  const byShipping = Object.fromEntries(
    (Object.keys(LAUNCH_PAYMENT_METHODS) as Shipping[]).map((s) => [
      s,
      [...LAUNCH_PAYMENT_METHODS[s], ...online].filter((m) => enabled.has(m.provider_id)),
    ]),
  ) as Record<Shipping, { provider_id: string; code: string }[]>;

  res.json({
    shipping,
    payment_methods: shipping ? byShipping[shipping] : [],
    by_shipping: byShipping,
  });
}
