import { completeCartWorkflow } from "@medusajs/medusa/core-flows";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { assertNotCallForPrice } from "../../lib/call-for-price";
import type { BigNumberInput } from "@medusajs/framework/types";
import { paymentShippingError } from "../../lib/payment-rule";
import { isGatewayProvider, money, sameAmount } from "../../lib/payments/gateways";

/**
 * #625 launch rule, enforced on the server at checkout (the storefront only hides options):
 * pay at showroom needs store pickup, and cash on delivery needs home delivery.
 * Also refuses a cart holding a call-for-price item (#719; this is the hook's one handler).
 */
completeCartWorkflow.hooks.validate(async ({ cart }, { container }) => {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const { data: carts } = await query.graph({
    entity: "cart",
    fields: [
      "items.variant_id",
      "shipping_methods.shipping_option_id",
      "payment_collection.payment_sessions.provider_id",
      "payment_collection.payment_sessions.status",
      "payment_collection.payment_sessions.amount",
      "total",
    ],
    filters: { id: cart.id },
  });
  const row = carts[0] as
    | {
        items?: { variant_id: string | null }[];
        shipping_methods?: { shipping_option_id?: string | null }[];
        payment_collection?: {
          payment_sessions?: { provider_id: string; status: string; amount?: BigNumberInput }[];
        };
        total?: BigNumberInput;
      }
    | undefined;
  await assertNotCallForPrice(
    container,
    (row?.items ?? []).map((i) => i.variant_id),
  );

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
