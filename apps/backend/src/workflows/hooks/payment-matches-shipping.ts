import { completeCartWorkflow } from "@medusajs/medusa/core-flows";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { assertNotCallForPrice } from "../../lib/call-for-price";
import { assertSaleQuantities } from "../../lib/sale-unit";
import { saveOrderSaleUnits } from "../../lib/order-sale-unit";
import type { BigNumberInput, MedusaContainer } from "@medusajs/framework/types";
import { districtIdOf } from "../../lib/bd-district";
import {
  itemsTotalWithoutFee,
  LAUNCH_PAYMENT_METHODS,
  paymentShippingError,
  ruleBlocks,
} from "../../lib/payment-rule";
import { isGatewayProvider, money, sameAmount } from "../../lib/payments/gateways";
import { paymentFeeOf, paymentRules } from "../../lib/settings/schemas";
import { PICKUP_OFF, storePickupEnabled } from "../../lib/store-pickup";
import { SHOWROOM_PROVIDER } from "../../lib/seed-store";
import { SHOP_SETTINGS_MODULE } from "../../modules/shop-settings";
import type ShopSettingsModuleService from "../../modules/shop-settings/service";

/** Payment provider → the method code admin rules use (#494), for the methods paid later. */
const METHOD_CODE = new Map<string, string>(
  Object.values(LAUNCH_PAYMENT_METHODS)
    .flat()
    .map((m) => [m.provider_id, m.code]),
);

/** The shopper-facing refusal per rule; the storefront re-checks first, so this is the backstop. */
const RULE_ERROR = {
  min_order: "This payment method needs a larger order. Please choose another payment method.",
  max_order:
    "This payment method is not available for an order this size. Please choose another payment method.",
  district:
    "This payment method is not available for your delivery district. Please choose another payment method.",
} as const;

/**
 * #625 launch rule, enforced on the server at checkout (the storefront only hides options):
 * pay at showroom needs store pickup, and cash on delivery needs home delivery; neither while store
 * pickup is switched off (issue 1434); and the admin
 * payment rules (#494): min and max items total, and delivery districts.
 * Also refuses a cart holding a call-for-price item (#719; this is the hook's one handler), or
 * a line whose quantity breaks its variant's sale unit (issue 840).
 */
completeCartWorkflow.hooks.validate(async ({ cart }, { container }) => {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const { data: carts } = await query.graph({
    entity: "cart",
    fields: [
      "items.variant_id",
      "items.quantity",
      "items.metadata",
      "items.total",
      "shipping_methods.shipping_option_id",
      "payment_collection.payment_sessions.provider_id",
      "payment_collection.payment_sessions.status",
      "payment_collection.payment_sessions.amount",
      "payment_collection.payment_sessions.payment.refunds.id",
      "total",
      "item_total",
      "completed_at",
      "shipping_address.city",
    ],
    filters: { id: cart.id },
  });
  const row = carts[0] as
    | {
        items?: {
          variant_id: string | null;
          quantity: unknown;
          metadata?: Record<string, unknown> | null;
          total?: BigNumberInput;
        }[];
        shipping_methods?: { shipping_option_id?: string | null }[];
        payment_collection?: {
          payment_sessions?: {
            provider_id: string;
            status: string;
            amount?: BigNumberInput;
            payment?: { refunds?: { id: string }[] } | null;
          }[];
        };
        total?: BigNumberInput;
        item_total?: BigNumberInput;
        completed_at?: unknown;
        shipping_address?: { city?: string | null } | null;
      }
    | undefined;
  await assertNotCallForPrice(
    container,
    (row?.items ?? []).map((i) => i.variant_id),
  );
  // Every line still fits its variant's sale unit (issue 840): staff may have raised a minimum
  // since the line was added.
  await assertSaleQuantities(container, row?.items ?? []);

  const optionIds = (row?.shipping_methods ?? [])
    .map((m) => m.shipping_option_id)
    .filter((id): id is string => !!id);
  const { data: options } = optionIds.length
    ? await query.graph({
        entity: "shipping_option",
        fields: ["id", "service_zone.fulfillment_set.type"],
        filters: { id: optionIds },
      })
    : { data: [] };
  const fulfillmentTypes = (
    options as { service_zone?: { fulfillment_set?: { type?: string } } }[]
  ).map((o) => o.service_zone?.fulfillment_set?.type ?? "unknown");

  const providers = (row?.payment_collection?.payment_sessions ?? [])
    .filter((s) => s.status !== "canceled" && s.status !== "error")
    .map((s) => s.provider_id);

  const error = paymentShippingError(providers, fulfillmentTypes);
  if (error) throw new MedusaError(MedusaError.Types.NOT_ALLOWED, error);

  // Store pickup switched off in Theme & layout (issue 1434): a cart still holding a pickup
  // method or a showroom payment from before is refused; orders already placed are not touched.
  if (
    (fulfillmentTypes.includes("pickup") || providers.includes(SHOWROOM_PROVIDER)) &&
    !(await storePickupEnabled(container))
  ) {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, PICKUP_OFF);
  }

  // Admin → Payments rules (#494), the same check the payment-methods list makes, for the
  // methods paid later (cash on delivery, pay at showroom). Never for an online gateway: by now
  // the shopper has paid, and refusing would leave money taken with no order. A gateway's rules
  // were checked when its payment started (the storefront asks the list first).
  const rules = paymentRules(
    await container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE).getSetting("payments"),
  );
  const facts = {
    // Without the online-payment fee line (issue 494).
    itemTotal: itemsTotalWithoutFee(row ?? {}),
    district: districtIdOf(row?.shipping_address?.city),
  };
  for (const provider of providers.filter((p) => !isGatewayProvider(p))) {
    const code = METHOD_CODE.get(provider);
    const blocked = code
      ? ruleBlocks(
          rules.find((r) => r.code === code),
          facts,
        )
      : null;
    if (blocked) throw new MedusaError(MedusaError.Types.NOT_ALLOWED, RULE_ERROR[blocked]);
  }

  // The online-payment fee (issue 494) belongs to a gateway payment only. The server removes it
  // when a cash-on-delivery or showroom session is created; this is the backstop.
  if (
    providers.some((p) => !isGatewayProvider(p)) &&
    (row?.items ?? []).some((i) => paymentFeeOf(i))
  ) {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      "This order has an online payment fee. Please choose the payment method again.",
    );
  }

  // Staff already sent this money back (issue 518): it cannot pay for an order any more. They
  // record that under the cart's lock, which this workflow holds too.
  if (
    !row?.completed_at && // an order placed before is only read again
    row?.payment_collection?.payment_sessions?.some(
      (s) => isGatewayProvider(s.provider_id) && s.payment?.refunds?.length,
    )
  ) {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      "This payment was refunded. Please start the payment again.",
    );
  }

  // An online gateway was asked for the session's amount (#491). Medusa drops a session when the
  // cart total changes; this is the second lock: a gateway payment never completes a cart whose
  // total is not exactly that amount.
  const total = money(row?.total ?? 0);
  for (const s of row?.payment_collection?.payment_sessions ?? []) {
    if (s.status === "canceled" || s.status === "error" || !isGatewayProvider(s.provider_id)) {
      continue;
    }
    if (!sameAmount(money(s.amount ?? -1), total)) {
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        "The payment does not match the cart total. Please start the payment again.",
      );
    }
  }
});

// The unit each line was sold in stays on the order (issue 840). Medusa declares `orderCreated`
// in the workflow (it runs once the order exists) but leaves it out of the typed hook list.
type OrderCreated = (
  handler: (data: { order_id: string }, context: { container: MedusaContainer }) => Promise<void>,
) => void;
(completeCartWorkflow.hooks as unknown as { orderCreated: OrderCreated }).orderCreated(
  async ({ order_id }, { container }) => {
    await saveOrderSaleUnits(container, order_id);
  },
);
