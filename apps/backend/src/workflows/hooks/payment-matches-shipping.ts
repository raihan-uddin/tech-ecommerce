import { completeCartWorkflow } from "@medusajs/medusa/core-flows";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { assertNotCallForPrice } from "../../lib/call-for-price";
import { hasOrder, holdsMoney, justCopied } from "../../lib/cart-owner";
import {
  assertCartStock,
  busyAsRefusal,
  settleReservations,
  type StockLine,
} from "../../lib/cart-stock";
import { assertCartPrices } from "../../lib/cart-price";
import { writeOrderMetadataKey } from "../../lib/order-metadata";
import { missingProducts, STOCK_SHORT } from "../../lib/stock-short";
import { refuseShortOrder } from "../../lib/payments/short-order";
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
import { paymentStanding } from "../../lib/payments/gateway-events";
import { refundOpen } from "../../lib/payments/refund-needed";
import { sessionRef } from "../../lib/payments/gateway-provider";
import { isGatewayProvider, money, sameAmount } from "../../lib/payments/gateways";
import { settleDiscounts, showOrderCodesOf } from "../../lib/payments/kept-discount";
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
 * a line whose quantity breaks its variant's sale unit (issue 840), or lines that together need
 * more of a product than there is (issue 1775), or prices that are not today's (issue 1814).
 */
completeCartWorkflow.hooks.validate(async ({ cart }, { container }) => {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const { data: carts } = await query.graph({
    entity: "cart",
    fields: [
      "completed_at",
      "sales_channel_id",
      "items.variant_id",
      "items.quantity",
      "items.metadata",
      "items.total",
      "shipping_methods.shipping_option_id",
      "payment_collection.payment_sessions.provider_id",
      "payment_collection.payment_sessions.status",
      "payment_collection.payment_sessions.amount",
      "payment_collection.payment_sessions.id",
      "total",
      "item_total",
      "shipping_address.city",
    ],
    filters: { id: cart.id },
  });
  const row = carts[0] as
    | {
        completed_at?: Date | string | null;
        sales_channel_id?: string | null;
        items?: {
          variant_id: string | null;
          quantity: unknown;
          metadata?: Record<string, unknown> | null;
          total?: BigNumberInput;
        }[];
        shipping_methods?: { shipping_option_id?: string | null }[];
        payment_collection?: {
          payment_sessions?: {
            id: string;
            provider_id: string;
            status: string;
            amount?: BigNumberInput;
          }[];
        };
        total?: BigNumberInput;
        item_total?: BigNumberInput;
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

  // Medusa reserves line by line and would oversell. Not for a completed cart (sent twice, it
  // answers with its order, whose stock is already reserved), and never for an online gateway: by
  // now the shopper has paid, and refusing would leave money taken with no order.
  if (!row?.completed_at && !providers.some(isGatewayProvider)) {
    await assertCartPrices(container, cart.id);
    await assertCartStock(container, row?.sales_channel_id, row?.items ?? []);
  }

  // Never for an online gateway: that money belongs to this cart, whoever has a copy.
  if (!row?.completed_at && justCopied(cart.id) && !providers.some(isGatewayProvider)) {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      "The products of this cart are in a new cart now. Please order from there.",
    );
  }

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

  // This money was sent back, or staff were told to send it back (issue 518): it cannot pay for an
  // order any more, and while they decide the cart takes no other payment. They record that under
  // the cart's lock, which this workflow holds too. An order placed before is only read again; the
  // cart's mark alone does not say that there is one.
  if (!row?.completed_at || !(await hasOrder(container, cart.id))) {
    let returned = (await refundOpen(cart.id)) || (await holdsMoney(container, cart.id));
    for (const s of row?.payment_collection?.payment_sessions ?? []) {
      returned ||=
        isGatewayProvider(s.provider_id) &&
        (await paymentStanding(sessionRef(s.id))) === "returned";
    }
    if (returned) {
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        "This payment was refunded, or our team is refunding it. No order can be placed with it.",
      );
    }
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

// Medusa declares these two hooks in the workflow but leaves them out of the typed hook list.
type Hook<T> = (
  handler: (data: T, context: { container: MedusaContainer }) => Promise<void>,
) => void;
const hooks = completeCartWorkflow.hooks as unknown as {
  beforePaymentAuthorization: Hook<{ input: { id: string } }>;
  orderCreated: Hook<{ order_id: string; cart_id: string }>;
};

// Right after Medusa's reservation, which goes line by line and part by part (issue 1775): each line
// is moved to one location that has all of it. Two checkouts at the same moment can both pass the
// check above; of two that together took too much, the later one always sees it here, and Medusa
// takes its order and reservations back. A cart whose money is taken at an online gateway, or may
// be, is arranged as well as it goes and not refused (issue 1820): what is missing is written on
// its order. This is also the last moment before bKash takes the money.
hooks.beforePaymentAuthorization(async ({ input }, { container }) => {
  await showOrderCodesOf(container, input.id);
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "cart",
    fields: [
      "sales_channel_id",
      "order.id",
      "order.items.id",
      "order.items.title",
      "order.items.variant_id",
      "order.items.quantity",
      "payment_collection.payment_sessions.provider_id",
      "payment_collection.payment_sessions.status",
    ],
    filters: { id: input.id },
  });
  const cart = data[0] as unknown as {
    sales_channel_id?: string | null;
    order?: {
      id: string;
      items?: (StockLine & { title?: string | null })[] | null;
    } | null;
    payment_collection?: { payment_sessions?: { provider_id: string; status: string }[] };
  };
  const online = (cart.payment_collection?.payment_sessions ?? []).some(
    (s) => s.status !== "canceled" && s.status !== "error" && isGatewayProvider(s.provider_id),
  );
  const short = await settleReservations(
    container,
    cart.sales_channel_id,
    cart.order?.items ?? [],
  ).catch((err: Error) => {
    if (!online) throw busyAsRefusal(err);
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn(`[stock] the lines of cart ${input.id} stay where Medusa put them: ${err.message}`);
    return null;
  });
  // Not known: the subscriber counts (order-paid-without-stock.ts).
  if (!short) return;
  if (!online && !short.length) return;
  const refused = short.length ? await refuseShortOrder(container, input.id) : undefined;
  if (refused) throw refused;
  // Also when nothing is missing (an empty list): staff are told what the checkout saw, not what a
  // later count finds. Nobody else has this order yet, so no lock.
  await writeOrderMetadataKey(container, cart.order!.id, STOCK_SHORT, () => missingProducts(short));
});

// The unit each line was sold in stays on the order (issue 840), and the coupon a customer paid
// with is counted (issue 1814); runs once the order exists.
hooks.orderCreated(async ({ order_id, cart_id }, { container }) => {
  await saveOrderSaleUnits(container, order_id);
  await settleDiscounts(container, order_id, cart_id);
});
