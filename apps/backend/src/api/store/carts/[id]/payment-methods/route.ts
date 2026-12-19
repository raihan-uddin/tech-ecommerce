import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import type { BigNumberInput } from "@medusajs/framework/types";
import { districtIdOf } from "../../../../../lib/bd-district";
import {
  applyPaymentRules,
  itemsTotalWithoutFee,
  LAUNCH_PAYMENT_METHODS,
  shippingChoice,
  type OfferedMethod,
  type Shipping,
} from "../../../../../lib/payment-rule";
import { offeredGateways } from "../../../../../lib/payments/gateway-config";
import { storePickupEnabled } from "../../../../../lib/store-pickup";
import { paymentRules } from "../../../../../lib/settings/schemas";
import { SHOP_SETTINGS_MODULE } from "../../../../../modules/shop-settings";
import type ShopSettingsModuleService from "../../../../../modules/shop-settings/service";

type CartRow = {
  item_total?: BigNumberInput | null;
  items?: { metadata?: unknown; total?: BigNumberInput | null }[] | null;
  shipping_address?: { city?: string | null } | null;
  region?: { payment_providers?: { id: string; is_enabled?: boolean }[] } | null;
  shipping_methods?: { shipping_option_id?: string | null }[];
};

/**
 * GET /store/carts/:id/payment-methods (#625): which payment methods the payment step shows.
 * Delivery → cash on delivery; store pickup → pay at showroom (none while pickup is switched off
 * in Theme & layout, issue 1434); then any online gateway that is
 * switched on (#494). The first method is the default. Only methods enabled on the cart's
 * region are listed. The same rule is enforced again when the cart completes
 * (workflows/hooks/payment-matches-shipping.ts), so this list is for display only.
 *
 * Response:
 * - `shipping`: the cart's current choice ("delivery" | "pickup"), or null before one is picked
 * - `payment_methods`: what to show now (empty until a shipping method is picked)
 * - `by_shipping`: the methods for each choice, so the page can update without another call
 *
 * Admin → Payments (#494) then decides the order, the names (`?locale=bn` for বাংলা) and
 * which methods this cart may use: min and max items total, and districts. A method limited to
 * some districts carries them in `districts`, so the page can hide it as the shopper picks a
 * district; once the cart has an address, the list here already leaves it out.
 *
 * Each method carries `fee_percent` (issue 494): the online-payment fee the shopper pays on
 * items + delivery, rounded up to whole taka. The page shows it; the server charges it when the
 * payment session is created (lib/payments/payment-fee.ts).
 *
 * Delivery fees are the shipping options' prices (core `GET /store/shipping-options?cart_id=`),
 * seeded from client.json and edited in admin.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY);
  const { data: carts } = await query.graph({
    entity: "cart",
    fields: [
      "item_total",
      "items.metadata",
      "items.total",
      "shipping_address.city",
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
  const rules = paymentRules(
    await req.scope.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE).getSetting("payments"),
  );
  const facts = {
    // Without the online-payment fee line (issue 494): the fee never decides the methods.
    itemTotal: itemsTotalWithoutFee(cart),
    district: districtIdOf(cart.shipping_address?.city),
  };
  // Medusa's locale middleware moves `?locale=` (or `x-medusa-locale`) to `req.locale`.
  const asked = (req as { locale?: string }).locale ?? req.query.locale;
  const locale = typeof asked === "string" && asked.toLowerCase().startsWith("bn") ? "bn" : "en";
  const byShipping = Object.fromEntries(
    (Object.keys(LAUNCH_PAYMENT_METHODS) as Shipping[]).map((s) => [
      s,
      applyPaymentRules(
        [...LAUNCH_PAYMENT_METHODS[s], ...online].filter((m) => enabled.has(m.provider_id)),
        rules,
        facts,
        locale,
      ),
    ]),
  ) as Record<Shipping, OfferedMethod[]>;
  // Store pickup switched off (issue 1434): nothing to pay at the showroom with.
  if (!(await storePickupEnabled(req.scope))) byShipping.pickup = [];

  res.json({
    shipping,
    payment_methods: shipping ? byShipping[shipping] : [],
    by_shipping: byShipping,
  });
}
