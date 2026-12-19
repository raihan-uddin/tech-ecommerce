import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { SHOP_SETTINGS_MODULE } from "../modules/shop-settings";
import { SHOWROOM_PROVIDER } from "./seed-store";

/**
 * Store pickup is on (issue 1434): the published theme's `store_pickup` switch (Admin → Theme &
 * layout, the same flag the storefront reads). A theme saved before the switch existed has no
 * value and keeps pickup on.
 */
export async function storePickupEnabled(container: MedusaContainer): Promise<boolean> {
  const theme = (await container
    .resolve<{ getSetting(key: string): Promise<unknown> }>(SHOP_SETTINGS_MODULE)
    .getSetting("theme")) as { flags?: { store_pickup?: unknown } } | null;
  return theme?.flags?.store_pickup !== false;
}

/** The shopper-facing refusal while pickup is off. */
export const PICKUP_OFF = "Store pickup is not available. Please choose home delivery.";

/** Which of `ids` are store-pickup shipping options (their fulfilment set's type is "pickup"). */
export async function pickupOptionIds(
  container: MedusaContainer,
  ids: string[],
): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "shipping_option",
    fields: ["id", "service_zone.fulfillment_set.type"],
    filters: { id: ids },
  });
  return new Set(
    (data as { id: string; service_zone?: { fulfillment_set?: { type?: string } } }[])
      .filter((o) => o.service_zone?.fulfillment_set?.type === "pickup")
      .map((o) => o.id),
  );
}

/**
 * `POST /store/carts/:id/shipping-methods` and `POST /store/shipping-options/:id/calculate`: a
 * store-pickup option is refused (400) while pickup is off. Orders already placed are not touched.
 */
export async function pickupShippingGuard(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  try {
    if (await storePickupEnabled(req.scope)) return next();
    const bodyId = (req.body as { option_id?: unknown } | undefined)?.option_id;
    const id = req.originalUrl.includes("/shipping-options/") ? req.params.id : bodyId;
    if (typeof id === "string" && (await pickupOptionIds(req.scope, [id])).has(id)) {
      return next(new MedusaError(MedusaError.Types.NOT_ALLOWED, PICKUP_OFF));
    }
    next();
  } catch (err) {
    next(err);
  }
}

/** `POST /store/payment-collections/:id/payment-sessions`: no "Pay at showroom" while pickup is off. */
export async function showroomSessionGuard(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  try {
    const provider = (req.body as { provider_id?: unknown } | undefined)?.provider_id;
    if (provider === SHOWROOM_PROVIDER && !(await storePickupEnabled(req.scope))) {
      return next(new MedusaError(MedusaError.Types.NOT_ALLOWED, PICKUP_OFF));
    }
    next();
  } catch (err) {
    next(err);
  }
}

/** `GET /store/shipping-options`: the store-pickup options are left out while pickup is off. */
export async function hidePickupOptions(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  try {
    if (await storePickupEnabled(req.scope)) return next();
    const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "shipping_option",
      fields: ["id"],
    });
    const pickup = await pickupOptionIds(
      req.scope,
      (data as { id: string }[]).map((o) => o.id),
    );
    const json = res.json.bind(res);
    res.json = ((body: { shipping_options?: { id: string }[] } | undefined) =>
      json(
        body && Array.isArray(body.shipping_options)
          ? { ...body, shipping_options: body.shipping_options.filter((o) => !pickup.has(o.id)) }
          : body,
      )) as typeof res.json;
    next();
  } catch (err) {
    next(err);
  }
}
