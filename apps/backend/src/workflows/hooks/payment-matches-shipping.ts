import { completeCartWorkflow } from "@medusajs/medusa/core-flows";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { paymentShippingError } from "../../lib/payment-rule";

/**
 * #625 launch rule, enforced on the server at checkout (the storefront only hides options):
 * pay at showroom needs store pickup, and cash on delivery needs home delivery.
 */
completeCartWorkflow.hooks.validate(async ({ cart }, { container }) => {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const { data: carts } = await query.graph({
    entity: "cart",
    fields: [
      "shipping_methods.shipping_option_id",
      "payment_collection.payment_sessions.provider_id",
      "payment_collection.payment_sessions.status",
    ],
    filters: { id: cart.id },
  });
  const row = carts[0] as
    | {
        shipping_methods?: { shipping_option_id?: string | null }[];
        payment_collection?: { payment_sessions?: { provider_id: string; status: string }[] };
      }
    | undefined;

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
});
